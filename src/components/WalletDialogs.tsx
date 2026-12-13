import React, { useMemo, useState } from 'react';
import { Calendar, Clock } from 'lucide-react';
import { formatClp } from '../domain/calculations';
import {
  buildChileTimestamp,
  formatDateTimeMillisEsCl,
  formatShortChipDate,
  getChileNowParts,
  pad2,
} from '../domain/chileCalendar';
import {
  evaluateWithdrawal,
  formatDeliveryDuration,
  INT32_MAX,
  INT32_MIN,
} from '../domain/walletEngine';
import type {
  ReceivedPaymentEntity,
  WalletMovementEntity,
  WithdrawalDiscountType,
  WithdrawalStatus,
} from '../types/models';
import { ChileDatePickerModal, ModalBackdrop } from './CommonDialogs';

export const WalletIncomeDialog: React.FC<{
  liveDateIso: string;
  onClose: () => void;
  onConfirm: (data: { amountClp: number; timestampMillis: number }) => Promise<boolean>;
}> = ({ liveDateIso, onClose, onConfirm }) => {
  const [amountText, setAmountText] = useState('');
  const [selectedDateIso, setSelectedDateIso] = useState(liveDateIso);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [busy, setBusy] = useState(false);

  const trimmed = amountText.trim();
  const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  const isValid =
    trimmed.length > 0 &&
    Number.isSafeInteger(parsed) &&
    parsed > 0 &&
    parsed <= INT32_MAX;
  const errorMessage =
    trimmed.length > 0 && !isValid ? 'Ingresa un monto entero mayor a $0.' : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || busy) return;
    setBusy(true);
    const ts =
      selectedDateIso === liveDateIso
        ? Date.now()
        : buildChileTimestamp(selectedDateIso, 14, 0);
    const ok = await onConfirm({ amountClp: parsed, timestampMillis: ts });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <>
      <ModalBackdrop onClose={onClose}>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <h2 className="text-[18px] font-bold text-[#102A43]">Agregar ingreso</h2>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Monto ($ CLP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              autoFocus
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/\D+/g, '').slice(0, 9))}
              placeholder="Ej: 25000"
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {errorMessage && (
              <p className="text-[12px] font-medium text-[#DC2626] mt-1">{errorMessage}</p>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Fecha del movimiento
            </label>
            <button
              type="button"
              onClick={() => setShowDatePicker(true)}
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] bg-[#F0F4F8] text-left text-[14px] font-semibold text-[#102A43] flex items-center justify-between cursor-pointer hover:bg-[#E6EEF6]"
            >
              <span>{formatShortChipDate(selectedDateIso)}</span>
              <Calendar className="w-4 h-4 text-[#486581]" />
            </button>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isValid || busy}
              className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
            >
              Agregar
            </button>
          </div>
        </form>
      </ModalBackdrop>

      {showDatePicker && (
        <ChileDatePickerModal
          initialDateIso={selectedDateIso}
          onClose={() => setShowDatePicker(false)}
          onSelectDate={(iso) => setSelectedDateIso(iso)}
        />
      )}
    </>
  );
};

export const WalletWithdrawDialog: React.FC<{
  availableBalanceClp: number;
  onClose: () => void;
  onConfirm: (data: {
    amountText: string;
    discountType: WithdrawalDiscountType;
    percentageText: string;
    fixedDiscountText: string;
    withdrawalStatus?: WithdrawalStatus;
    receivedAmountClp?: number;
  }) => Promise<{ ok: boolean; error?: string }>;
}> = ({ availableBalanceClp, onClose, onConfirm }) => {
  const [amountText, setAmountText] = useState('');
  const [discountType, setDiscountType] = useState<WithdrawalDiscountType>('NONE');
  const [percentageText, setPercentageText] = useState('');
  const [fixedDiscountText, setFixedDiscountText] = useState('');
  const [withdrawalStatus, setWithdrawalStatus] = useState<WithdrawalStatus>('EN_CAMINO');
  const [receivedAmountOverride, setReceivedAmountOverride] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const evaluation = useMemo(
    () =>
      evaluateWithdrawal({
        amountText,
        availableBalanceClp,
        discountType,
        percentageText,
        fixedDiscountText,
      }),
    [amountText, availableBalanceClp, discountType, percentageText, fixedDiscountText]
  );

  const discountDisplay =
    evaluation.discountError === null && evaluation.discountClp !== null
      ? formatClp(evaluation.discountClp)
      : '—';

  const netDisplay =
    evaluation.amountError === null &&
    evaluation.discountError === null &&
    evaluation.netAmountClp !== null
      ? formatClp(evaluation.netAmountClp)
      : '—';

  const projectedDisplay =
    evaluation.amountError === null && evaluation.projectedBalanceClp !== null
      ? formatClp(evaluation.projectedBalanceClp)
      : '—';

  const effectiveReceivedText =
    receivedAmountOverride !== null
      ? receivedAmountOverride
      : evaluation.netAmountClp !== null
        ? String(evaluation.netAmountClp)
        : '';
  const parsedReceived =
    effectiveReceivedText.trim().length > 0 && /^\d+$/.test(effectiveReceivedText.trim())
      ? Number(effectiveReceivedText.trim())
      : NaN;
  const isReceivedAmountValid =
    withdrawalStatus !== 'RECIBIDO' ||
    (Number.isSafeInteger(parsedReceived) && parsedReceived >= 0 && parsedReceived <= INT32_MAX);

  const discountOptions: Array<{ key: WithdrawalDiscountType; label: string }> = [
    { key: 'NONE', label: 'Sin descuento' },
    { key: 'PERCENTAGE', label: 'Porcentaje' },
    { key: 'FIXED_AMOUNT', label: 'Monto fijo' },
    { key: 'FREE', label: 'Retiro gratis' },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evaluation.isValid || !isReceivedAmountValid || busy) return;
    setBusy(true);
    setSubmitError(null);
    const res = await onConfirm({
      amountText,
      discountType,
      percentageText,
      fixedDiscountText,
      withdrawalStatus,
      receivedAmountClp:
        withdrawalStatus === 'RECIBIDO' && Number.isSafeInteger(parsedReceived)
          ? parsedReceived
          : undefined,
    });
    setBusy(false);
    if (res.ok) {
      onClose();
    } else if (res.error) {
      setSubmitError(res.error);
    }
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[18px] font-bold text-[#102A43]">Retirar de billetera</h2>
          <span className="text-[12px] font-semibold text-[#486581] tabular-nums">
            Disponible: {formatClp(availableBalanceClp)}
          </span>
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            Monto retirado de Saldo para retirar ($ CLP)
          </label>
          <input
            type="text"
            inputMode="numeric"
            maxLength={9}
            autoFocus
            value={amountText}
            onChange={(e) => {
              setSubmitError(null);
              setAmountText(e.target.value.replace(/\D+/g, '').slice(0, 9));
            }}
            placeholder="Mínimo 3000"
            className={`w-full h-11 px-3 rounded-[12px] border text-[16px] font-semibold text-[#102A43] focus:outline-none tabular-nums ${
              !evaluation.isAmountEmpty && evaluation.amountError
                ? 'border-[#DC2626] bg-[#FEE2E2]/30'
                : 'border-[#D9E2EC] focus:border-[#102A43]'
            }`}
          />
          {evaluation.amountError && (
            <p
              className={`text-[12px] mt-1 ${
                evaluation.isAmountEmpty
                  ? 'text-[#627D98]'
                  : 'font-medium text-[#DC2626]'
              }`}
            >
              {evaluation.amountError}
            </p>
          )}
        </div>

        <div>
          <span className="block text-[12px] font-semibold text-[#486581] mb-1.5">
            Descuento por retiro
          </span>
          <div className="grid grid-cols-2 gap-2">
            {discountOptions.map((opt) => {
              const selected = discountType === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setSubmitError(null);
                    setDiscountType(opt.key);
                  }}
                  className={`h-11 px-2.5 rounded-[12px] text-[13px] font-semibold transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                      : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC] hover:bg-[#E4EBF2]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {discountType === 'PERCENTAGE' && (
          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Porcentaje de descuento (%)
            </label>
            <div className="relative">
              <input
                type="text"
                inputMode="decimal"
                maxLength={8}
                value={percentageText}
                onChange={(e) => {
                  setSubmitError(null);
                  setPercentageText(e.target.value.replace(/[^\d.,-]/g, '').slice(0, 8));
                }}
                placeholder="Ej: 2,5"
                className={`w-full h-11 pl-3 pr-9 rounded-[12px] border text-[16px] font-semibold text-[#102A43] focus:outline-none tabular-nums ${
                  !evaluation.isDiscountEmpty && evaluation.discountError
                    ? 'border-[#DC2626] bg-[#FEE2E2]/30'
                    : 'border-[#D9E2EC] focus:border-[#102A43]'
                }`}
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-bold text-[#486581]">
                %
              </span>
            </div>
            {evaluation.discountError && (
              <p
                className={`text-[12px] mt-1 ${
                  evaluation.isDiscountEmpty
                    ? 'text-[#627D98]'
                    : 'font-medium text-[#DC2626]'
                }`}
              >
                {evaluation.discountError}
              </p>
            )}
          </div>
        )}

        {discountType === 'FIXED_AMOUNT' && (
          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Monto fijo de descuento ($ CLP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              value={fixedDiscountText}
              onChange={(e) => {
                setSubmitError(null);
                setFixedDiscountText(e.target.value.replace(/\D+/g, '').slice(0, 9));
              }}
              placeholder="Ej: 500"
              className={`w-full h-11 px-3 rounded-[12px] border text-[16px] font-semibold text-[#102A43] focus:outline-none tabular-nums ${
                !evaluation.isDiscountEmpty && evaluation.discountError
                  ? 'border-[#DC2626] bg-[#FEE2E2]/30'
                  : 'border-[#D9E2EC] focus:border-[#102A43]'
              }`}
            />
            {evaluation.discountError && (
              <p
                className={`text-[12px] mt-1 ${
                  evaluation.isDiscountEmpty
                    ? 'text-[#627D98]'
                    : 'font-medium text-[#DC2626]'
                }`}
              >
                {evaluation.discountError}
              </p>
            )}
          </div>
        )}

        <div>
          <span className="block text-[12px] font-semibold text-[#486581] mb-1.5">
            Estado del retiro
          </span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { key: 'EN_CAMINO', label: 'En camino' },
                { key: 'RECIBIDO', label: 'Ya recibido' },
              ] as Array<{ key: WithdrawalStatus; label: string }>
            ).map((opt) => {
              const selected = withdrawalStatus === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => {
                    setSubmitError(null);
                    setWithdrawalStatus(opt.key);
                  }}
                  className={`h-11 px-2.5 rounded-[12px] text-[13px] font-semibold transition-colors cursor-pointer ${
                    selected
                      ? opt.key === 'EN_CAMINO'
                        ? 'bg-[#FEF3C7] text-[#B45309] border-[1.5px] border-[#D97706]'
                        : 'bg-[#D1FAE5] text-[#065F46] border-[1.5px] border-[#059669]'
                      : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC] hover:bg-[#E4EBF2]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {withdrawalStatus === 'RECIBIDO' && (
          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Monto real recibido ($ CLP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              value={effectiveReceivedText}
              onChange={(e) => {
                setSubmitError(null);
                setReceivedAmountOverride(e.target.value.replace(/\D+/g, '').slice(0, 9));
              }}
              placeholder="Ej: 19500"
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {!isReceivedAmountValid && (
              <p className="text-[12px] font-medium text-[#DC2626] mt-1">
                Ingresa un monto entero mayor o igual a $0.
              </p>
            )}
          </div>
        )}

        {/* Live simulation block */}
        <div className="rounded-[14px] bg-[#F0F4F8] border border-[#D9E2EC] p-3.5 space-y-2">
          <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
            Simulación en vivo
          </div>
          <div className="space-y-1.5 text-[13.5px] tabular-nums">
            <div className="flex justify-between items-center">
              <span className="text-[#486581]">Descuento</span>
              <strong className="text-[#102A43]">{discountDisplay}</strong>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-[#486581]">Te llegaría</span>
              <strong className="text-[#059669]">{netDisplay}</strong>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-[#486581]">Saldo que quedaría</span>
              <strong className="text-[#102A43]">{projectedDisplay}</strong>
            </div>
          </div>
        </div>

        {submitError && (
          <p className="text-[12.5px] font-medium text-[#DC2626]">{submitError}</p>
        )}

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!evaluation.isValid || !isReceivedAmountValid || busy}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
          >
            Confirmar retiro
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};

export const WalletMarkWithdrawalReceivedDialog: React.FC<{
  movement: WalletMovementEntity;
  mode: 'MARK_RECEIVED' | 'CORRECT';
  onClose: () => void;
  onConfirm: (params: {
    movement: WalletMovementEntity;
    receivedAmountClp: number;
    receivedAtMillis: number;
    isCorrection: boolean;
  }) => Promise<boolean>;
}> = ({ movement, mode, onClose, onConfirm }) => {
  const initialReceivedAt = useMemo(
    () =>
      mode === 'CORRECT' && typeof movement.receivedAtMillis === 'number'
        ? movement.receivedAtMillis
        : Date.now(),
    [mode, movement.receivedAtMillis]
  );
  const initialParts = useMemo(() => getChileNowParts(initialReceivedAt), [initialReceivedAt]);

  const [amountText, setAmountText] = useState(() =>
    mode === 'CORRECT' && typeof movement.receivedAmountClp === 'number'
      ? String(movement.receivedAmountClp)
      : String(movement.netAmountClp)
  );
  const [selectedDateIso, setSelectedDateIso] = useState(initialParts.dateIso);
  const [hourText, setHourText] = useState(() => pad2(initialParts.hour));
  const [minuteText, setMinuteText] = useState(() => pad2(initialParts.minute));
  const [timeTouched, setTimeTouched] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [busy, setBusy] = useState(false);

  const trimmedAmt = amountText.trim();
  const parsedAmt = /^\d+$/.test(trimmedAmt) ? Number(trimmedAmt) : NaN;
  const isAmountValid =
    trimmedAmt.length > 0 &&
    Number.isSafeInteger(parsedAmt) &&
    parsedAmt >= 0 &&
    parsedAmt <= INT32_MAX;

  const hourNum = /^\d{1,2}$/.test(hourText.trim()) ? Number(hourText.trim()) : NaN;
  const minuteNum = /^\d{1,2}$/.test(minuteText.trim()) ? Number(minuteText.trim()) : NaN;
  const isTimeValid =
    Number.isInteger(hourNum) &&
    hourNum >= 0 &&
    hourNum <= 23 &&
    Number.isInteger(minuteNum) &&
    minuteNum >= 0 &&
    minuteNum <= 59;

  const resolvedReceivedAtMillis = useMemo(() => {
    if (!timeTouched) return initialReceivedAt;
    if (!isTimeValid) return initialReceivedAt;
    return buildChileTimestamp(selectedDateIso, hourNum, minuteNum);
  }, [timeTouched, initialReceivedAt, isTimeValid, selectedDateIso, hourNum, minuteNum]);

  const diffClp = isAmountValid ? parsedAmt - movement.netAmountClp : null;
  const deliveryDurationMs = resolvedReceivedAtMillis - movement.timestampMillis;

  const handleSetNow = () => {
    const now = Date.now();
    const parts = getChileNowParts(now);
    setSelectedDateIso(parts.dateIso);
    setHourText(pad2(parts.hour));
    setMinuteText(pad2(parts.minute));
    setTimeTouched(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAmountValid || !isTimeValid || busy) return;
    setBusy(true);
    const ok = await onConfirm({
      movement,
      receivedAmountClp: parsedAmt,
      receivedAtMillis: resolvedReceivedAtMillis,
      isCorrection: mode === 'CORRECT',
    });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <>
      <ModalBackdrop onClose={onClose}>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <h2 className="text-[18px] font-bold text-[#102A43]">
            {mode === 'CORRECT' ? 'Corregir retiro recibido' : 'Marcar retiro como recibido'}
          </h2>

          <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3 space-y-1 text-[12.5px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#486581]">Retirado de Saldo para retirar</span>
              <strong className="text-[#102A43]">{formatClp(movement.amountClp)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[#486581]">Neto esperado</span>
              <strong className="text-[#102A43]">{formatClp(movement.netAmountClp)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[#486581]">Fecha de retiro</span>
              <span className="font-semibold text-[#486581]">
                {formatDateTimeMillisEsCl(movement.timestampMillis)}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Monto real recibido ($ CLP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              autoFocus
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/\D+/g, '').slice(0, 9))}
              placeholder="Ej: 19500"
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {trimmedAmt.length > 0 && !isAmountValid && (
              <p className="text-[12px] font-medium text-[#DC2626] mt-1">
                Ingresa un monto entero mayor o igual a $0.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-semibold text-[#486581]">
                Fecha y hora de recepción
              </label>
              <button
                type="button"
                onClick={handleSetNow}
                className="text-[12px] font-bold text-[#102A43] hover:underline cursor-pointer"
              >
                Usar ahora
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowDatePicker(true)}
                className="h-11 px-3 rounded-[12px] border border-[#D9E2EC] bg-[#F0F4F8] text-left text-[14px] font-semibold text-[#102A43] flex items-center justify-between cursor-pointer hover:bg-[#E6EEF6]"
              >
                <span>{formatShortChipDate(selectedDateIso)}</span>
                <Calendar className="w-4 h-4 text-[#486581]" />
              </button>

              <div className="flex items-center gap-1.5 h-11 px-3 rounded-[12px] border border-[#D9E2EC] bg-white">
                <Clock className="w-4 h-4 text-[#486581] shrink-0" />
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Hora de recepción"
                  maxLength={2}
                  value={hourText}
                  onChange={(e) => {
                    setTimeTouched(true);
                    setHourText(e.target.value.replace(/\D+/g, '').slice(0, 2));
                  }}
                  className="w-10 text-center text-[15px] font-semibold text-[#102A43] focus:outline-none tabular-nums"
                />
                <span className="font-bold text-[#486581]">:</span>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Minuto de recepción"
                  maxLength={2}
                  value={minuteText}
                  onChange={(e) => {
                    setTimeTouched(true);
                    setMinuteText(e.target.value.replace(/\D+/g, '').slice(0, 2));
                  }}
                  className="w-10 text-center text-[15px] font-semibold text-[#102A43] focus:outline-none tabular-nums"
                />
                <span className="text-[12px] font-medium text-[#627D98] ml-auto">hrs</span>
              </div>
            </div>

            {!isTimeValid && (
              <p className="text-[12px] font-medium text-[#DC2626]">
                Ingresa una hora válida (00:00 a 23:59).
              </p>
            )}
          </div>

          <div className="rounded-[14px] bg-[#F0F4F8] border border-[#D9E2EC] p-3.5 space-y-1.5 text-[13px] tabular-nums">
            <div className="flex justify-between items-center">
              <span className="text-[#486581]">Diferencia vs esperado</span>
              <strong
                className={
                  diffClp === null
                    ? 'text-[#102A43]'
                    : diffClp > 0
                      ? 'text-[#059669]'
                      : diffClp < 0
                        ? 'text-[#DC2626]'
                        : 'text-[#102A43]'
                }
              >
                {diffClp === null
                  ? '—'
                  : diffClp === 0
                    ? '$0 (Exacto)'
                    : `${diffClp > 0 ? '+' : ''}${formatClp(diffClp)}`}
              </strong>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-[#486581]">Tiempo de demora</span>
              <strong className="text-[#102A43]">
                {formatDeliveryDuration(deliveryDurationMs)}
              </strong>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isAmountValid || !isTimeValid || busy}
              className="h-11 px-5 rounded-[12px] bg-[#059669] text-white text-[14px] font-bold hover:bg-[#047857] disabled:opacity-45 cursor-pointer"
            >
              {mode === 'CORRECT' ? 'Guardar' : 'Confirmar recibido'}
            </button>
          </div>
        </form>
      </ModalBackdrop>

      {showDatePicker && (
        <ChileDatePickerModal
          initialDateIso={selectedDateIso}
          onClose={() => setShowDatePicker(false)}
          onSelectDate={(iso) => {
            setSelectedDateIso(iso);
            setTimeTouched(true);
          }}
        />
      )}
    </>
  );
};

export const WalletAdjustBalanceDialog: React.FC<{
  currentBalanceClp: number;
  onClose: () => void;
  onConfirm: (targetBalanceClp: number) => Promise<{ ok: boolean }>;
}> = ({ currentBalanceClp, onClose, onConfirm }) => {
  const [step, setStep] = useState<1 | 2>(1);
  const [targetText, setTargetText] = useState('');
  const [busy, setBusy] = useState(false);

  const trimmed = targetText.trim();
  const hasNegative = trimmed.startsWith('-');
  const parsed = /^-?\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  const isValid =
    trimmed.length > 0 &&
    Number.isSafeInteger(parsed) &&
    parsed >= 0 &&
    parsed <= INT32_MAX;

  const errorMessage =
    hasNegative || (Number.isSafeInteger(parsed) && parsed < 0)
      ? 'El saldo real no puede ser negativo.'
      : trimmed.length > 0 && !isValid
        ? 'Ingresa un número entero válido.'
        : null;

  const targetBalanceClp = isValid ? parsed : 0;
  const diff = targetBalanceClp - currentBalanceClp;
  const formattedDiff = `${diff > 0 ? '+' : ''}${formatClp(diff)}`;

  return (
    <ModalBackdrop onClose={onClose}>
      {step === 1 ? (
        <div className="space-y-3.5">
          <h2 className="text-[18px] font-bold text-[#102A43]">Actualizar saldo real</h2>
          <p className="text-[13.5px] text-[#486581]">
            Ingresa el saldo exacto que ves en Saldo para retirar. Se creará un ajuste por la diferencia sin borrar tu historial.
          </p>

          <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] px-3.5 py-2.5 flex justify-between items-center text-[13px] tabular-nums">
            <span className="text-[#486581]">Saldo actual en Billetera</span>
            <strong className="text-[#102A43]">{formatClp(currentBalanceClp)}</strong>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Saldo real en Saldo para retirar ($ CLP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={10}
              autoFocus
              value={targetText}
              onChange={(e) => setTargetText(e.target.value.replace(/[^\d-]/g, '').slice(0, 10))}
              placeholder="Ej: 45000"
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {errorMessage && (
              <p className="text-[12px] font-medium text-[#DC2626] mt-1">{errorMessage}</p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!isValid}
              onClick={() => setStep(2)}
              className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
            >
              Continuar
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <h2 className="text-[18px] font-bold text-[#102A43]">Confirmar ajuste de saldo</h2>

          <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3.5 text-[13.5px] space-y-2 tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#486581]">Cuánto había</span>
              <strong className="text-[#102A43]">{formatClp(currentBalanceClp)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-[#486581]">Cuánto quedará</span>
              <strong className="text-[#102A43]">{formatClp(targetBalanceClp)}</strong>
            </div>
            <div className="flex justify-between border-t border-[#D9E2EC] pt-2">
              <span className="text-[#486581]">Diferencia (ajuste)</span>
              <strong
                className={
                  diff > 0
                    ? 'text-[#059669]'
                    : diff < 0
                      ? 'text-[#DC2626]'
                      : 'text-[#102A43]'
                }
              >
                {formattedDiff}
              </strong>
            </div>
          </div>

          <p className="text-[13px] text-[#486581]">
            {diff !== 0
              ? `Se agregará un movimiento de ajuste por ${formattedDiff} conservando todo tu historial.`
              : 'El saldo ingresado ya coincide con tu Billetera. No se creará ningún movimiento.'}
          </p>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => setStep(1)}
              className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
            >
              Volver
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const res = await onConfirm(targetBalanceClp);
                setBusy(false);
                if (res.ok) onClose();
              }}
              className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
            >
              Confirmar
            </button>
          </div>
        </div>
      )}
    </ModalBackdrop>
  );
};

export const WalletEditMovementDialog: React.FC<{
  movement: WalletMovementEntity;
  onClose: () => void;
  onSave: (newAmountClp: number) => Promise<boolean>;
}> = ({ movement, onClose, onSave }) => {
  const [amountText, setAmountText] = useState(String(movement.amountClp));
  const [busy, setBusy] = useState(false);

  const title =
    movement.type === 'INGRESO'
      ? 'Editar ingreso'
      : movement.type === 'RETIRO'
        ? 'Editar retiro'
        : 'Editar ajuste';

  const trimmed = amountText.trim();
  const isSyntaxValid =
    trimmed.length > 0 &&
    /^-?\d+$/.test(trimmed) &&
    Number.isSafeInteger(Number(trimmed)) &&
    Number(trimmed) >= INT32_MIN &&
    Number(trimmed) <= INT32_MAX;

  const parsedVal = isSyntaxValid ? Number(trimmed) : NaN;

  let errorMsg: string | null = null;
  if (trimmed.length > 0 && !isSyntaxValid) {
    errorMsg = 'Ingresa un número entero válido.';
  } else if (isSyntaxValid) {
    if ((movement.type === 'INGRESO' || movement.type === 'RETIRO') && parsedVal <= 0) {
      errorMsg = 'El monto debe ser un entero mayor a $0.';
    } else if (movement.type === 'AJUSTE' && parsedVal === 0) {
      errorMsg = 'El ajuste debe ser distinto de $0.';
    }
  }

  const canSave = isSyntaxValid && errorMsg === null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || busy) return;
    setBusy(true);
    const ok = await onSave(parsedVal);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <h2 className="text-[18px] font-bold text-[#102A43]">{title}</h2>

        {movement.linkedPaymentSyncId && (
          <div className="rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] p-3 text-[12.5px] text-[#102A43]">
            Movimiento vinculado a un pago recibido.
          </div>
        )}

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            Monto ($ CLP)
          </label>
          <input
            type="text"
            inputMode={movement.type === 'AJUSTE' ? 'text' : 'numeric'}
            maxLength={11}
            autoFocus
            value={amountText}
            onChange={(e) => {
              const raw = e.target.value;
              if (movement.type === 'AJUSTE') {
                setAmountText(raw.replace(/[^0-9-]/g, '').slice(0, 11));
              } else {
                setAmountText(raw.replace(/\D+/g, '').slice(0, 9));
              }
            }}
            className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
          />
          {movement.type === 'AJUSTE' && (
            <p className="text-[12px] text-[#627D98] mt-1">
              Puedes usar signo negativo (-) si el ajuste reduce el saldo.
            </p>
          )}
          {errorMsg && (
            <p className="text-[12px] font-medium text-[#DC2626] mt-1">{errorMsg}</p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!canSave || busy}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
          >
            Guardar
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};

export const ReceivedPaymentEditorDialog: React.FC<{
  editingPayment: ReceivedPaymentEntity | null;
  isLinkedToWallet: boolean;
  rangeLabel: string;
  periodStatusLabel: string;
  defaultDateIso: string;
  liveDateIso: string;
  onClose: () => void;
  onSave: (data: {
    amountClp: number;
    timestampMillis: number;
    dateIso: string;
    note: string;
  }) => Promise<boolean>;
}> = ({
  editingPayment,
  isLinkedToWallet,
  rangeLabel,
  periodStatusLabel,
  defaultDateIso,
  liveDateIso,
  onClose,
  onSave,
}) => {
  const initialPickerDate = editingPayment
    ? getChileNowParts(editingPayment.timestampMillis).dateIso
    : liveDateIso;

  const [amountText, setAmountText] = useState(
    editingPayment ? String(editingPayment.amountClp) : ''
  );
  const [selectedDateIso, setSelectedDateIso] = useState(initialPickerDate);
  const [note, setNote] = useState(editingPayment?.note ?? '');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [busy, setBusy] = useState(false);

  const trimmed = amountText.trim();
  const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : NaN;
  const isValid =
    trimmed.length > 0 &&
    Number.isSafeInteger(parsed) &&
    parsed >= 1 &&
    parsed <= INT32_MAX;

  const errorMessage =
    trimmed.length > 0 && !isValid ? 'Ingresa un monto entero mayor a $0.' : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || busy) return;
    setBusy(true);

    const timestampMillis =
      editingPayment && selectedDateIso === initialPickerDate
        ? editingPayment.timestampMillis
        : selectedDateIso === liveDateIso
          ? Date.now()
          : buildChileTimestamp(selectedDateIso, 14, 0);

    const dateIso = editingPayment
      ? editingPayment.dateIso.trim() || selectedDateIso
      : defaultDateIso;

    const ok = await onSave({
      amountClp: parsed,
      timestampMillis,
      dateIso,
      note,
    });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <>
      <ModalBackdrop onClose={onClose}>
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <h2 className="text-[18px] font-bold text-[#102A43]">
            {editingPayment ? 'Editar pago recibido' : 'Registrar pago recibido'}
          </h2>

          <div className="rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] px-3.5 py-2.5 text-[12.5px] font-semibold text-[#102A43]">
            {editingPayment
              ? `Periodo asociado: ${rangeLabel}`
              : `Se asociará al periodo: ${rangeLabel} (${periodStatusLabel})`}
          </div>

          {editingPayment && isLinkedToWallet && (
            <div className="rounded-[12px] bg-[#FEF3C7] border border-[#F59E0B]/40 px-3.5 py-2.5 text-[12.5px] font-medium text-[#92400E]">
              Este pago está vinculado a Billetera: al guardar, el ingreso se actualizará automáticamente.
            </div>
          )}

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Monto recibido ($ CLP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={9}
              autoFocus
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/\D+/g, '').slice(0, 9))}
              placeholder="Ej: 45000"
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {errorMessage && (
              <p className="text-[12px] font-medium text-[#DC2626] mt-1">{errorMessage}</p>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Fecha del depósito / pago
            </label>
            <button
              type="button"
              onClick={() => setShowDatePicker(true)}
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] bg-[#F0F4F8] text-left text-[14px] font-semibold text-[#102A43] flex items-center justify-between cursor-pointer hover:bg-[#E6EEF6]"
            >
              <span>{formatShortChipDate(selectedDateIso)}</span>
              <Calendar className="w-4 h-4 text-[#486581]" />
            </button>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Nota (opcional)
            </label>
            <input
              type="text"
              maxLength={300}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ej: Transferencia semanal"
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43]"
            />
          </div>

          {!editingPayment && (
            <p className="text-[12px] text-[#627D98]">
              Usa números enteros en pesos chilenos.
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!isValid || busy}
              className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
            >
              Guardar
            </button>
          </div>
        </form>
      </ModalBackdrop>

      {showDatePicker && (
        <ChileDatePickerModal
          initialDateIso={selectedDateIso}
          onClose={() => setShowDatePicker(false)}
          onSelectDate={(iso) => setSelectedDateIso(iso)}
        />
      )}
    </>
  );
};

export const AddPaymentToWalletConfirmDialog: React.FC<{
  payment: ReceivedPaymentEntity;
  onNo: () => void;
  onYes: () => Promise<void>;
}> = ({ payment, onNo, onYes }) => {
  const [busy, setBusy] = useState(false);

  return (
    <ModalBackdrop onClose={onNo}>
      <div className="space-y-4">
        <h2 className="text-[18px] font-bold text-[#102A43]">
          ¿Quieres agregarlo a la billetera?
        </h2>
        <div className="space-y-2 text-[14px] text-[#486581]">
          <p>
            Se registrará un ingreso vinculado por{' '}
            <strong className="text-[#102A43]">{formatClp(payment.amountClp)}</strong> en tu Billetera.
          </p>
          <p className="text-[13px] text-[#627D98]">
            Si eliges No, el pago quedará guardado solo en Pagos recibidos.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={onNo}
            className="h-11 px-5 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            No
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onYes();
              setBusy(false);
              onNo();
            }}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-50 cursor-pointer"
          >
            Sí
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};
