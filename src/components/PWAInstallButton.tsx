import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (!isInstallable && !isIOS) {
    return null;
  }

  return (
    <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
      <div className="flex items-center gap-2.5">
        <Smartphone className="w-5 h-5 text-[#102A43]" />
        <h2 className="text-[16px] font-semibold text-[#102A43]">
          Instalar en pantalla de inicio
        </h2>
      </div>
      <p className="text-[12.5px] text-[#486581]">
        Úsala como aplicación en pantalla completa, sin barras del navegador y con acceso directo desde tu teléfono.
      </p>

      {isInstallable ? (
        <button
          type="button"
          onClick={() => void install()}
          className="w-full h-12 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Instalar aplicación
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="w-full h-12 rounded-[14px] bg-[#E6EEF6] border border-[#D9E2EC] text-[#102A43] font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#D9E2EC] cursor-pointer"
        >
          <Share className="w-4 h-4" />
          Cómo agregar en iPhone (Safari)
        </button>
      )}

      {showIOSGuide && (
        <div
          className="fixed top-0 left-0 right-0 z-50 bg-[#0B1F33]/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          style={{ height: 'var(--visual-viewport-height, 100dvh)' }}
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="bg-white border border-[#D9E2EC] rounded-[20px] shadow-xl w-full max-w-[400px] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[17px] font-bold text-[#102A43]">
                Agregar a pantalla de inicio
              </h3>
              <button
                type="button"
                aria-label="Cerrar instrucciones"
                onClick={() => setShowIOSGuide(false)}
                className="w-11 h-11 -mr-2 rounded-full hover:bg-[#F0F4F8] flex items-center justify-center text-[#486581] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ol className="space-y-2.5 text-[13.5px] text-[#486581] list-decimal pl-5">
              <li>
                Toca el botón <strong className="text-[#102A43]">Compartir</strong> en la barra inferior de Safari.
              </li>
              <li>
                Desliza hacia abajo y selecciona{' '}
                <strong className="text-[#102A43]">Agregar a inicio</strong>.
              </li>
              <li>
                Confirma tocando <strong className="text-[#102A43]">Agregar</strong> arriba a la derecha.
              </li>
            </ol>

            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full h-11 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
