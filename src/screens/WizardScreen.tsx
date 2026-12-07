import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2 } from 'lucide-react';
import { formatClp, formatPercent, parseRetentionInput } from '../domain/calculations';
import { getPaymentPeriodFullTitle } from '../domain/chileCalendar';
import { useKeyboardOpen } from '../hooks/useIOSViewport';
import { useAppState } from '../state/AppStateContext';
import type { PaymentPeriodType } from '../types/models';

export const WizardScreen: React.FC = () => {
  const { completeWizard, skipWizard } = useAppState();
  const isKeyboardOpen = useKeyboardOpen();

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(1);
  const [weekdayBaseText, setWeekdayBaseText] = useState('1500');
  const [weekendBaseText, setWeekendBaseText] = useState('2000');
  const [skuValueText, setSkuValueText] = useState('100');
  const [minSkuText, setMinSkuText] = useState('1');
  const [retentionText, setRetentionText] = useState('15.25');
  const [periodType, setPeriodType] = useState<PaymentPeriodType>('WEEKLY_MONDAY');
  const [saving, setSaving] = useState(false);

  const weekdayNum = parseInt(weekdayBaseText, 10);
  const weekendNum = parseInt(weekendBaseText, 10);
  const skuValNum = parseInt(skuValueText, 10);
  const minSkuNum = parseInt(minSkuText, 10);
  const retentionNum = parseRetentionInput(retentionText);

  const isStepValid = (() => {
    if (step === 1) return weekdayBaseText.length > 0 && Number.isFinite(weekdayNum) && weekdayNum >= 0;
    if (step === 2) return weekendBaseText.length > 0 && Number.isFinite(weekendNum) && weekendNum >= 0;
    if (step === 3) {
      return (
        skuValueText.length > 0 &&
        Number.isFinite(skuValNum) &&
        skuValNum >= 0 &&
        minSkuText.length > 0 &&
        Number.isFinite(minSkuNum) &&
        minSkuNum >= 1
      );
    }
    if (step === 4) return retentionNum !== null;
    return true;
  })();

  const progressPercent = step === 1 ? 25 : step === 2 ? 50 : step === 3 ? 75 : 100;

  const handleFinish = async () => {
    if (saving) return;
    setSaving(true);
    await completeWizard({
      weekdayBaseClp: Number.isFinite(weekdayNum) ? weekdayNum : 1500,
      weekendHolidayBaseClp: Number.isFinite(weekendNum) ? weekendNum : 2000,
      skuValueClp: Number.isFinite(skuValNum) ? skuValNum : 100,
      minSkuCount: Number.isFinite(minSkuNum) ? Math.max(1, minSkuNum) : 1,
      retentionPercent: retentionNum ?? 15.25,
      paymentPeriodType: periodType,
    });
    setSaving(false);
  };

  return (
    <div className="h-[100dvh] w-full bg-[#F0F4F8] flex flex-col overflow-hidden">
      {/* Header */}
      <header
        className="shrink-0 w-full pb-8 text-white"
        style={{
          background: 'linear-gradient(180deg, #0B1F33 0%, #1B3B5A 100%)',
          paddingTop: 'calc(1.5rem + env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(1rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(1rem, env(safe-area-inset-right, 0px))',
        }}
      >
        <div className="max-w-[580px] mx-auto space-y-2.5">
          <h1 className="font-display font-bold text-[22px] leading-[28px]">
            Bienvenido a Control Pickers
          </h1>
          <p className="text-[13px] text-[#CBD5E1] font-medium">
            {step <= 4 ? `Ajuste inicial · Paso ${step} de 4` : 'Resumen de tus parámetros'}
          </p>
          <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full bg-[#FCD34D] rounded-full transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </header>

      {/* Main central card */}
      <main
        className="flex-1 min-h-0 overflow-y-auto scroll-region no-scrollbar px-safe -mt-4 pt-1"
        style={{
          paddingBottom: isKeyboardOpen
            ? 'calc(1.5rem + var(--keyboard-height, 0px))'
            : 'calc(7.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="max-w-[580px] mx-auto bg-white border border-[#D9E2EC] rounded-[18px] p-5 shadow-sm">
          {step === 1 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-bold text-[#102A43]">
                  Base por pedido en días hábiles (BRUTO)
                </h2>
                <p className="text-[13.5px] text-[#486581] mt-1">
                  Ingresa el monto base que recibes de lunes a viernes antes de sumar los artículos.
                </p>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  Base hábil ($)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={weekdayBaseText}
                  onChange={(e) => setWeekdayBaseText(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  className="w-full h-12 px-3.5 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
              </div>
              <div className="grid grid-cols-4 gap-2">
                {['1500', '2000', '2400', '3000'].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setWeekdayBaseText(val)}
                    className={`h-11 rounded-[10px] text-[13px] font-semibold tabular-nums cursor-pointer ${
                      weekdayBaseText === val
                        ? 'bg-[#E6EEF6] text-[#102A43] border border-[#102A43]'
                        : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
                    }`}
                  >
                    {formatClp(Number(val))}
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-bold text-[#102A43]">
                  Base en fines de semana y festivos (BRUTO)
                </h2>
                <p className="text-[13.5px] text-[#486581] mt-1">
                  Define la tarifa base que aplica sábados, domingos y fechas especiales.
                </p>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  Base Sáb/Dom/Fest ($)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={weekendBaseText}
                  onChange={(e) => setWeekendBaseText(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  className="w-full h-12 px-3.5 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
              </div>
              <div className="grid grid-cols-4 gap-2">
                {['1500', '2000', '2500', '3000'].map((val) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setWeekendBaseText(val)}
                    className={`h-11 rounded-[10px] text-[13px] font-semibold tabular-nums cursor-pointer ${
                      weekendBaseText === val
                        ? 'bg-[#E6EEF6] text-[#102A43] border border-[#102A43]'
                        : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
                    }`}
                  >
                    {formatClp(Number(val))}
                  </button>
                ))}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-bold text-[#102A43]">
                  Pago adicional por SKU (BRUTO)
                </h2>
                <p className="text-[13.5px] text-[#486581] mt-1">
                  Indica el valor de cada producto distinto y desde qué número de SKU comienza a sumarse.
                </p>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  Monto por SKU ($)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  value={skuValueText}
                  onChange={(e) => setSkuValueText(e.target.value.replace(/\D+/g, '').slice(0, 5))}
                  className="w-full h-12 px-3.5 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  A partir del SKU # (1 = desde el primero)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  placeholder="Ej: 1 o 6"
                  value={minSkuText}
                  onChange={(e) => setMinSkuText(e.target.value.replace(/\D+/g, '').slice(0, 3))}
                  className="w-full h-12 px-3.5 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
              </div>

              <div className="rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] p-3.5 text-[13px] font-medium text-[#102A43]">
                {!Number.isFinite(minSkuNum) || minSkuNum <= 1
                  ? `Se sumarán ${formatClp(Number.isFinite(skuValNum) ? skuValNum : 0)} desde el 1° SKU.`
                  : `Los primeros ${minSkuNum - 1} SKU quedan cubiertos en la base y se paga desde el SKU #${minSkuNum}.`}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-bold text-[#102A43]">
                  Retención y frecuencia de pago
                </h2>
                <p className="text-[13.5px] text-[#486581] mt-1">
                  Porcentaje descontado sobre tu bruto acumulado y la periodicidad de tus liquidaciones.
                </p>
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  Retención tributaria (%)
                </label>
                <div className="relative">
                  <input
                    type="text"
                    inputMode="decimal"
                    maxLength={6}
                    placeholder="15.25"
                    value={retentionText}
                    onChange={(e) =>
                      setRetentionText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))
                    }
                    className="w-full h-12 pl-3.5 pr-9 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                  />
                  <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[15px] font-bold text-[#486581]">
                    %
                  </span>
                </div>
              </div>

              <div>
                <span className="block text-[12px] font-semibold text-[#486581] mb-2">
                  Ciclo de liquidación
                </span>
                <div className="space-y-2">
                  {(
                    [
                      'WEEKLY_MONDAY',
                      'BIWEEKLY_1_15_16_END',
                      'MONTHLY_1',
                    ] as PaymentPeriodType[]
                  ).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setPeriodType(opt)}
                      className={`w-full min-h-[44px] px-3.5 py-3 rounded-[12px] border flex items-center gap-3 text-left cursor-pointer ${
                        periodType === opt
                          ? 'bg-[#E6EEF6] border-[#102A43] text-[#102A43]'
                          : 'bg-white border-[#D9E2EC] text-[#486581] hover:bg-[#F0F4F8]'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          periodType === opt ? 'border-[#102A43]' : 'border-[#94A3B8]'
                        }`}
                      >
                        {periodType === opt && (
                          <span className="w-2.5 h-2.5 rounded-full bg-[#102A43]" />
                        )}
                      </span>
                      <span className="text-[14px] font-semibold">
                        {getPaymentPeriodFullTitle(opt)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <p className="text-[12px] text-[#627D98]">
                Podrás modificar estos valores en cualquier momento desde Configuración.
              </p>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-[18px] font-bold text-[#102A43]">Confirma tus parámetros</h2>
                <p className="text-[13.5px] text-[#486581] mt-1">
                  Verifica tus tarifas antes de comenzar a registrar pedidos.
                </p>
              </div>

              <div className="divide-y divide-[#D9E2EC] text-[14px] tabular-nums">
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#486581]">Base L–V (Bruto)</span>
                  <strong className="text-[#102A43]">{formatClp(weekdayNum || 0)}</strong>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#486581]">Base Sáb/Dom/Festivos (Bruto)</span>
                  <strong className="text-[#102A43]">{formatClp(weekendNum || 0)}</strong>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#486581]">Monto por SKU (Bruto)</span>
                  <strong className="text-[#102A43]">{formatClp(skuValNum || 0)}</strong>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#486581]">SKU inicial</span>
                  <strong className="text-[#102A43]">
                    {minSkuNum <= 1
                      ? '1 (desde el primero)'
                      : `${minSkuNum} (desde el SKU #${minSkuNum})`}
                  </strong>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#486581]">Retención</span>
                  <strong className="text-[#102A43]">{formatPercent(retentionNum ?? 15.25)}</strong>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <span className="text-[#486581]">Ciclo de liquidación</span>
                  <strong className="text-[#102A43] text-right">
                    {getPaymentPeriodFullTitle(periodType)}
                  </strong>
                </div>
              </div>

              <div className="rounded-[12px] bg-[#FEF3C7]/70 border border-[#F59E0B]/40 p-3.5 text-[12.5px] font-medium text-[#102A43]">
                También podrás sumar bonos adicionales o marcar festivos personalizados desde Configuración.
              </div>
            </div>
          )}
        </div>
      </main>

      {/* Fixed bottom action bar */}
      {!isKeyboardOpen && (
        <footer
          className="fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-[#D9E2EC] shadow-[0_-4px_12px_rgba(16,42,67,0.06)] px-safe pt-3"
          style={{
            paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
        <div className="max-w-[580px] mx-auto space-y-2">
          <div className="flex items-center gap-3">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3 | 4 | 5)}
                className="h-12 px-4 rounded-[14px] border border-[#D9E2EC] bg-white text-[#102A43] font-bold text-[14px] flex items-center gap-1.5 hover:bg-[#F0F4F8] cursor-pointer whitespace-nowrap"
              >
                <ArrowLeft className="w-4 h-4" />
                Atrás
              </button>
            )}

            {step <= 4 ? (
              <button
                type="button"
                disabled={!isStepValid}
                onClick={() => setStep((s) => (s + 1) as 1 | 2 | 3 | 4 | 5)}
                className="flex-1 h-12 px-5 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                Siguiente
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleFinish}
                className="flex-1 h-12 px-5 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer whitespace-nowrap"
              >
                <CheckCircle2 className="w-4 h-4" />
                Guardar y comenzar
              </button>
            )}
          </div>

          {step <= 4 && (
            <div className="text-center">
              <button
                type="button"
                onClick={() => void skipWizard()}
                className="min-h-[44px] px-4 inline-flex items-center justify-center text-[13px] font-semibold text-[#486581] hover:text-[#102A43] cursor-pointer"
              >
                Configurar después
              </button>
            </div>
          )}
        </div>
        </footer>
      )}
    </div>
  );
};
