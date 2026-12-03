export interface ProcessedImagePayload {
  imageBase64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
}

export interface ReceiptScanResult {
  products: string[];
  orderCode: string;
  skuCount: number;
}

export async function preprocessReceiptImage(fileOrBlob: Blob): Promise<ProcessedImagePayload> {
  const bitmap = await createImageBitmap(fileOrBlob).catch(() => null);

  let width: number;
  let height: number;
  let drawSource: CanvasImageSource;
  let cleanup: (() => void) | null = null;

  if (bitmap) {
    width = bitmap.width;
    height = bitmap.height;
    drawSource = bitmap;
    cleanup = () => bitmap.close();
  } else {
    const url = URL.createObjectURL(fileOrBlob);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
      el.src = url;
    });
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    drawSource = img;
    cleanup = () => URL.revokeObjectURL(url);
  }

  try {
    let targetW = width;
    let targetH = height;

    // Long receipt/screenshot rule: height > width * 1.6 -> max 1200 x 2200
    if (height > width * 1.6) {
      const scale = Math.min(1, 1200 / width, 2200 / height);
      targetW = Math.max(1, Math.round(width * scale));
      targetH = Math.max(1, Math.round(height * scale));
    } else {
      const maxDim = Math.max(width, height);
      if (maxDim > 1600) {
        const scale = 1600 / maxDim;
        targetW = Math.max(1, Math.round(width * scale));
        targetH = Math.max(1, Math.round(height * scale));
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo procesar la imagen en el navegador.');
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(drawSource, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const base64 = dataUrl.split(',')[1] ?? '';
    if (!base64) {
      throw new Error('Error al comprimir la imagen.');
    }

    return {
      imageBase64: base64,
      mimeType: 'image/jpeg',
      width: targetW,
      height: targetH,
    };
  } finally {
    if (cleanup) cleanup();
  }
}

const MAX_RETRY_ATTEMPTS = 3;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('timeout') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    lower.includes('unavailable') ||
    lower.includes('503') ||
    lower.includes('429') ||
    lower.includes('resource exhausted') ||
    lower.includes('too many requests') ||
    lower.includes('try again later')
  );
}

export async function analyzeReceiptWithRetry(
  payload: ProcessedImagePayload,
  onProgress: (message: string, attempt: number) => void
): Promise<ReceiptScanResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Sin conexión a internet. Verifica tu red para escanear la boleta.');
  }

  let lastError: Error = new Error('No se pudo leer la boleta.');

  for (let attemptIndex = 0; attemptIndex < MAX_RETRY_ATTEMPTS; attemptIndex++) {
    const attemptNumber = attemptIndex + 1;
    if (attemptIndex === 0) {
      onProgress('Leyendo boleta...', attemptNumber);
    } else {
      onProgress(`Reintentando lectura (${attemptNumber}/${MAX_RETRY_ATTEMPTS})...`, attemptNumber);
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 31000);

      const response = await fetch('/api/scan-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: payload.imageBase64,
          mimeType: payload.mimeType,
          attemptIndex,
        }),
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      const json = (await response.json().catch(() => ({}))) as {
        productos?: unknown;
        orden?: unknown;
        error?: string;
        transient?: boolean;
      };

      if (!response.ok) {
        const msg = json.error || `Error del servidor (${response.status})`;
        const shouldRetry = Boolean(json.transient) || isTransientMessage(msg);
        if (shouldRetry && attemptIndex < MAX_RETRY_ATTEMPTS - 1) {
          lastError = new Error(msg);
          await sleep(500 * Math.pow(2, attemptIndex));
          continue;
        }
        throw new Error(msg);
      }

      const products = Array.isArray(json.productos)
        ? json.productos
            .filter((item): item is string => typeof item === 'string')
            .map((s) => s.trim())
            .filter((s) => s.length > 0)
        : [];
      const orderCode = typeof json.orden === 'string' ? json.orden.trim().replace(/\D+/g, '') : '';
      const skuCount = products.length;

      if (skuCount <= 0 && products.length === 0 && !orderCode) {
        throw new Error(
          'No se detectaron productos ni código de orden en la imagen. Prueba con una foto o captura más clara.'
        );
      }

      return {
        products,
        orderCode,
        skuCount,
      };
    } catch (err: unknown) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      const msg =
        errObj.name === 'AbortError'
          ? 'Tiempo de espera agotado al leer la boleta.'
          : errObj.message;
      lastError = new Error(msg);

      if ((errObj.name === 'AbortError' || isTransientMessage(msg)) && attemptIndex < MAX_RETRY_ATTEMPTS - 1) {
        await sleep(500 * Math.pow(2, attemptIndex));
        continue;
      }
      throw lastError;
    }
  }

  throw lastError;
}
