import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SYSTEM_INSTRUCTION = `Eres un extractor literal de boletas chilenas y capturas de pantalla de apps de picking.
Tu única tarea es transcribir uno por uno TODOS los productos reales visibles de arriba hacia abajo sin saltarte ninguno ni resumir ni fusionar líneas distintas.
Revisa con especial cuidado el primer producto debajo del encabezado y el último producto justo antes de Subtotal, Descuentos o Total.`;

const RECEIPT_PROMPT = `Extrae cada producto visible en esta boleta o captura de pantalla de pedido, recorriendo la imagen línea por línea de arriba hacia abajo sin saltarte ninguno.
Devuelve ÚNICAMENTE un JSON estricto donde "productos" aparezca PRIMERO que "orden":
"productos": arreglo de strings con TODOS los productos reales comprados o listados, en el mismo orden de arriba hacia abajo:
No omitas el primer producto bajo el encabezado ni el último producto antes de SUBTOTAL/TOTAL (por ejemplo bolsas, pan, frutas o ítems cortos).
No fusiones productos parecidos en líneas consecutivas (ej. distintos sabores, tamaños o variedades son elementos separados).
Si un mismo producto aparece escaneado en 2 líneas de compra separadas en la boleta, incluye ambas en el arreglo.
Si un producto pesable o con multiplicador ocupa una línea auxiliar arriba o abajo con peso/cantidad/precio unitario (ej. "0.450 KG x 2.990", "2 x $1.290", "2 UN"), mantén ese producto como 1 solo elemento (no cuentes la línea auxiliar como producto aparte, ni omitas el producto).
En capturas de app de picker, extrae cada tarjeta o fila de producto visible sin omitir ninguna.
Ignora ÚNICAMENTE líneas que no son productos: DCTO, DESCUENTO, AHORRO, PROMO, SUBTOTAL, NETO, IVA, TOTAL, VUELTO, PROPINA, medios de pago, fecha, hora, dirección, RUT o datos de caja/sucursal.
"orden": código SG o número de orden si aparece visible (solo números, o "" si no aparece).`;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY no está configurada en el servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const port = Number(process.env.PORT) || 3000;

  let upstreamAuthDomain = '';
  try {
    const rawCfg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
    ) as { authDomain?: string };
    upstreamAuthDomain = rawCfg.authDomain ?? '';
  } catch {
    upstreamAuthDomain = '';
  }

  if (upstreamAuthDomain) {
    app.use('/__', async (req, res) => {
      try {
        const targetUrl = new URL(req.originalUrl, `https://${upstreamAuthDomain}`);
        const headers = new Headers();
        for (const [key, value] of Object.entries(req.headers)) {
          if (!value) continue;
          const lower = key.toLowerCase();
          if (
            lower === 'host' ||
            lower === 'connection' ||
            lower === 'content-length' ||
            lower === 'accept-encoding'
          ) {
            continue;
          }
          headers.set(key, Array.isArray(value) ? value.join(', ') : value);
        }

        const method = req.method.toUpperCase();
        let body: BodyInit | undefined;
        if (method !== 'GET' && method !== 'HEAD') {
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          }
          if (chunks.length > 0) {
            body = new Uint8Array(Buffer.concat(chunks)) as unknown as BodyInit;
          }
        }

        const upstreamRes = await fetch(targetUrl.toString(), {
          method,
          headers,
          body,
          redirect: 'manual',
        });

        res.status(upstreamRes.status);

        const setCookies =
          typeof upstreamRes.headers.getSetCookie === 'function'
            ? upstreamRes.headers.getSetCookie()
            : [];
        if (setCookies.length > 0) {
          res.setHeader('set-cookie', setCookies);
        }

        upstreamRes.headers.forEach((value, key) => {
          const lower = key.toLowerCase();
          if (
            lower === 'content-encoding' ||
            lower === 'content-length' ||
            lower === 'transfer-encoding' ||
            lower === 'connection' ||
            lower === 'set-cookie'
          ) {
            return;
          }
          if (lower === 'location' && value.startsWith(`https://${upstreamAuthDomain}/`)) {
            const host = req.get('host');
            const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
            if (host) {
              res.setHeader(
                'location',
                value.replace(`https://${upstreamAuthDomain}`, `${proto}://${host}`)
              );
              return;
            }
          }
          res.setHeader(key, value);
        });

        const arrayBuf = await upstreamRes.arrayBuffer();
        res.send(Buffer.from(arrayBuf));
      } catch (err) {
        console.error('Firebase auth proxy error:', err);
        res.status(502).send('Error al conectar con el servidor de autenticación.');
      }
    });
  }

  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/scan-receipt', async (req, res) => {
    try {
      const { imageBase64, mimeType, attemptIndex } = req.body ?? {};

      if (typeof imageBase64 !== 'string' || imageBase64.length === 0) {
        res.status(400).json({ error: 'Imagen requerida.' });
        return;
      }

      if (imageBase64.length > 10 * 1024 * 1024) {
        res.status(400).json({ error: 'La imagen excede el tamaño máximo permitido.' });
        return;
      }

      const allowedMime = mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp'
        ? mimeType
        : 'image/jpeg';

      const attempt = typeof attemptIndex === 'number' ? attemptIndex : 0;
      const model = attempt === 1 ? 'gemini-4-hydrogen' : 'gemini-3.1-flash-lite';

      const ai = getAiClient();

      const config: {
        systemInstruction: string;
        responseMimeType: string;
        responseSchema: {
          type: Type;
          properties: Record<string, unknown>;
          required: string[];
          propertyOrdering: string[];
        };
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
      } = {
        systemInstruction: SYSTEM_INSTRUCTION,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            productos: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description:
                'Lista exacta en orden de arriba hacia abajo de cada producto real comprado o listado, un elemento por producto.',
            },
            orden: {
              type: Type.STRING,
              description:
                'Código SG o número de orden si aparece visible (solo números), o cadena vacía "" si no aparece.',
            },
          },
          required: ['productos', 'orden'],
          propertyOrdering: ['productos', 'orden'],
        },
      };

      if (model === 'gemini-4-hydrogen') {
        config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
      }

      const timeoutMs = 30000;
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('TIMEOUT: Tiempo de espera agotado al leer la boleta.')), timeoutMs);
      });

      const response = await Promise.race([
        ai.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: allowedMime,
                  data: imageBase64,
                },
              },
              { text: RECEIPT_PROMPT },
            ],
          },
          config,
        }),
        timeoutPromise,
      ]);

      const rawText = (response.text ?? '').trim();
      let parsed: { productos?: unknown; orden?: unknown } = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        res.status(502).json({ error: 'No se pudo interpretar la respuesta del lector de boletas.' });
        return;
      }

      const products = Array.isArray(parsed.productos)
        ? parsed.productos
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
        : [];

      const rawOrder = typeof parsed.orden === 'string' ? parsed.orden.trim() : '';
      const orderCode = rawOrder.replace(/\D+/g, '');

      res.json({
        productos: products,
        orden: orderCode,
        modelUsed: model,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Error inesperado al analizar la boleta.';
      const lower = message.toLowerCase();
      const isTransient =
        lower.includes('timeout') ||
        lower.includes('high demand') ||
        lower.includes('overloaded') ||
        lower.includes('unavailable') ||
        lower.includes('503') ||
        lower.includes('429') ||
        lower.includes('resource exhausted') ||
        lower.includes('too many requests') ||
        lower.includes('try again later');

      res.status(isTransient ? 503 : 500).json({
        error: message,
        transient: isTransient,
      });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const isHmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: isHmrDisabled ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    if (isHmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const patched = result.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled: WebSocket connect skipped */'
            )
            .replace(
              'setupForwardConsoleHandler(transport, forwardConsole);',
              '/* HMR disabled: forwardConsole skipped */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            );
          res.type('application/javascript').send(patched);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Control Pickers server listening on http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
