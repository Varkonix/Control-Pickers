import type {
  ReceivedPaymentEntity,
  WalletMovementEntity,
  WithdrawalDiscountType,
  WithdrawalStatus,
} from '../types/models';
import { formatClp } from './calculations';

export const MIN_WITHDRAWAL_CLP = 3000;
export const INT32_MIN = -2147483648;
export const INT32_MAX = 2147483647;

export interface WalletMovementSummaryItem {
  movement: WalletMovementEntity;
  signedDeltaClp: number;
  balanceAfterClp: number;
}

export interface WalletSummary {
  balanceClp: number;
  pendingWithdrawalsCount: number;
  pendingWithdrawalsExpectedNetClp: number;
  items: WalletMovementSummaryItem[]; // sorted newest to oldest
}

export interface WithdrawalEvaluation {
  isValid: boolean;
  amountClp: number | null;
  discountClp: number | null;
  netAmountClp: number | null;
  projectedBalanceClp: number | null;
  amountError: string | null;
  isAmountEmpty: boolean;
  discountError: string | null;
  isDiscountEmpty: boolean;
}

export function signedDeltaClp(movement: WalletMovementEntity): number {
  switch (movement.type) {
    case 'INGRESO':
      return movement.amountClp;
    case 'RETIRO':
      return -movement.amountClp;
    case 'AJUSTE':
      return movement.amountClp;
  }
}

export function resolveWithdrawalStatus(
  movement: Pick<WalletMovementEntity, 'type' | 'withdrawalStatus'>
): WithdrawalStatus | null {
  if (movement.type !== 'RETIRO') return null;
  return movement.withdrawalStatus === 'EN_CAMINO' ? 'EN_CAMINO' : 'RECIBIDO';
}

export function formatDeliveryDuration(durationMillis: number): string {
  const isNegative = durationMillis < 0;
  const absMs = Math.abs(Math.round(durationMillis));
  const totalMinutes = Math.floor(absMs / 60000);

  let text: string;
  if (totalMinutes < 1) {
    text = '< 1 min';
  } else if (totalMinutes < 60) {
    text = `${totalMinutes} min`;
  } else {
    const totalHours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    if (totalHours < 24) {
      text = remMinutes > 0 ? `${totalHours} h ${remMinutes} min` : `${totalHours} h`;
    } else {
      const days = Math.floor(totalHours / 24);
      const remHours = totalHours % 24;
      const dayLabel = days === 1 ? 'día' : 'días';
      text = remHours > 0 ? `${days} ${dayLabel} ${remHours} h` : `${days} ${dayLabel}`;
    }
  }

  return isNegative ? `-${text}` : text;
}

export function summarizeWallet(movements: WalletMovementEntity[]): WalletSummary {
  const sorted = [...movements].sort((a, b) => {
    if (a.timestampMillis !== b.timestampMillis) {
      return a.timestampMillis - b.timestampMillis;
    }
    if (a.id !== b.id) {
      return a.id - b.id;
    }
    return a.syncId.localeCompare(b.syncId);
  });

  let runningBalance = 0;
  let pendingWithdrawalsCount = 0;
  let pendingWithdrawalsExpectedNetClp = 0;
  const items: WalletMovementSummaryItem[] = [];

  for (const movement of sorted) {
    const delta = signedDeltaClp(movement);
    runningBalance += delta;
    if (movement.type === 'RETIRO' && resolveWithdrawalStatus(movement) === 'EN_CAMINO') {
      pendingWithdrawalsCount += 1;
      pendingWithdrawalsExpectedNetClp += Math.max(0, movement.netAmountClp);
    }
    items.push({
      movement,
      signedDeltaClp: delta,
      balanceAfterClp: runningBalance,
    });
  }

  return {
    balanceClp: runningBalance,
    pendingWithdrawalsCount,
    pendingWithdrawalsExpectedNetClp,
    items: items.reverse(),
  };
}

export function buildLinkedWalletSyncId(paymentSyncId: string): string {
  const clean = paymentSyncId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean.length === 0 ? 'wpay_payment' : `wpay_${clean}`;
}

export function parseDecimalPercentage(raw: string): {
  validFormat: boolean;
  inRange: boolean;
  digits: bigint;
  scale: number;
} {
  const normalized = raw.trim().replace(/,/g, '.');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) {
    return { validFormat: false, inRange: false, digits: 0n, scale: 0 };
  }

  const isNegative = normalized.startsWith('-');
  const unsigned = isNegative ? normalized.slice(1) : normalized;
  const dotIdx = unsigned.indexOf('.');
  const intPart = dotIdx >= 0 ? unsigned.slice(0, dotIdx) : unsigned;
  const fracPart = dotIdx >= 0 ? unsigned.slice(dotIdx + 1) : '';
  const scale = fracPart.length;

  let digits = BigInt(intPart + fracPart);
  if (isNegative) digits = -digits;

  const maxScaled = 100n * 10n ** BigInt(scale);
  const inRange = digits >= 0n && digits <= maxScaled;

  return { validFormat: true, inRange, digits, scale };
}

/**
 * Exact BigInt decimal implementation of:
 * BigDecimal(amountClp).multiply(percentage).divide(BigDecimal(100), 0, RoundingMode.CEILING).intValueExact()
 */
export function calculatePercentageDiscountClp(
  amountClp: number,
  percentageRaw: string
): number {
  if (amountClp <= 0) return 0;
  const parsed = parseDecimalPercentage(percentageRaw);
  if (!parsed.validFormat || parsed.digits <= 0n) return 0;

  const numerator = BigInt(amountClp) * parsed.digits;
  const denominator = 100n * 10n ** BigInt(parsed.scale);
  const result = (numerator + denominator - 1n) / denominator;

  const asNumber = Number(result);
  if (!Number.isFinite(asNumber) || asNumber > INT32_MAX) {
    return INT32_MAX;
  }
  return asNumber;
}

function parsePositiveIntStrict(raw: string): {
  isEmpty: boolean;
  isValidSyntax: boolean;
  value: number | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { isEmpty: true, isValidSyntax: false, value: null };
  }
  if (!/^-?\d+$/.test(trimmed)) {
    return { isEmpty: false, isValidSyntax: false, value: null };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < INT32_MIN || num > INT32_MAX) {
    return { isEmpty: false, isValidSyntax: false, value: null };
  }
  return { isEmpty: false, isValidSyntax: true, value: num };
}

export function evaluateWithdrawal(params: {
  amountText: string;
  availableBalanceClp: number;
  discountType: WithdrawalDiscountType;
  percentageText: string;
  fixedDiscountText: string;
}): WithdrawalEvaluation {
  const { amountText, availableBalanceClp, discountType, percentageText, fixedDiscountText } =
    params;

  const parsedAmount = parsePositiveIntStrict(amountText);
  let amountClp: number | null = null;
  let amountError: string | null = null;
  let isAmountEmpty = false;

  if (parsedAmount.isEmpty) {
    isAmountEmpty = true;
    amountError = 'Ingresa el monto que retiras de Saldo para retirar (mínimo $3.000).';
  } else if (!parsedAmount.isValidSyntax || parsedAmount.value === null || parsedAmount.value <= 0) {
    amountError = 'Ingresa un monto entero válido mayor a $0.';
  } else {
    amountClp = parsedAmount.value;
    if (amountClp < MIN_WITHDRAWAL_CLP) {
      amountError = 'El monto mínimo de retiro es $3.000.';
    } else if (amountClp > availableBalanceClp) {
      amountError = `No puedes retirar ${formatClp(amountClp)}. Saldo disponible: ${formatClp(availableBalanceClp)}.`;
    }
  }

  let projectedBalanceClp: number | null = null;
  if (amountClp !== null) {
    const diff = availableBalanceClp - amountClp;
    projectedBalanceClp = Math.min(INT32_MAX, Math.max(INT32_MIN, diff));
  }

  let discountClp: number | null = null;
  let netAmountClp: number | null = null;
  let discountError: string | null = null;
  let isDiscountEmpty = false;

  if (discountType === 'NONE' || discountType === 'FREE') {
    discountClp = 0;
    if (amountClp !== null) {
      netAmountClp = amountClp;
    }
  } else if (discountType === 'PERCENTAGE') {
    const trimmedPct = percentageText.trim();
    if (!trimmedPct) {
      isDiscountEmpty = true;
      discountError = 'Ingresa un porcentaje de descuento entre 0 y 100.';
    } else {
      const pct = parseDecimalPercentage(trimmedPct);
      if (!pct.validFormat) {
        discountError = 'Ingresa un porcentaje válido (ej: 2,5).';
      } else if (!pct.inRange) {
        discountError = 'El porcentaje debe estar entre 0 y 100.';
      } else if (amountClp !== null) {
        const calcDisc = calculatePercentageDiscountClp(amountClp, trimmedPct);
        if (calcDisc > amountClp) {
          discountError = 'El descuento no puede superar el monto a retirar.';
        } else {
          discountClp = calcDisc;
          netAmountClp = amountClp - calcDisc;
        }
      }
    }
  } else if (discountType === 'FIXED_AMOUNT') {
    const parsedFixed = parsePositiveIntStrict(fixedDiscountText);
    if (parsedFixed.isEmpty) {
      isDiscountEmpty = true;
      discountError = 'Ingresa el monto fijo de descuento en pesos.';
    } else if (!parsedFixed.isValidSyntax || parsedFixed.value === null || parsedFixed.value < 0) {
      discountError = 'Ingresa un descuento fijo válido en pesos enteros (0 o mayor).';
    } else {
      const fixedVal = parsedFixed.value;
      if (amountClp !== null && fixedVal > amountClp) {
        discountError = `El descuento (${formatClp(fixedVal)}) no puede superar el monto a retirar (${formatClp(amountClp)}).`;
      } else {
        discountClp = fixedVal;
        if (amountClp !== null) {
          netAmountClp = amountClp - fixedVal;
        }
      }
    }
  }

  const isValid =
    amountError === null &&
    discountError === null &&
    amountClp !== null &&
    discountClp !== null &&
    netAmountClp !== null &&
    amountClp >= MIN_WITHDRAWAL_CLP &&
    amountClp <= availableBalanceClp &&
    discountClp >= 0 &&
    discountClp <= amountClp;

  return {
    isValid,
    amountClp,
    discountClp,
    netAmountClp,
    projectedBalanceClp,
    amountError,
    isAmountEmpty,
    discountError,
    isDiscountEmpty,
  };
}

export function getPaymentEffectiveDateIso(
  payment: Pick<ReceivedPaymentEntity, 'dateIso' | 'timestampMillis'>,
  timestampToIso: (millis: number) => string
): string {
  const trimmed = payment.dateIso.trim();
  return trimmed.length > 0 ? trimmed : timestampToIso(payment.timestampMillis);
}
