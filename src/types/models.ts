export type ShiftType = 'AM' | 'PM' | 'FULL';

export type PaymentPeriodType = 'WEEKLY_MONDAY' | 'BIWEEKLY_1_15_16_END' | 'MONTHLY_1';

export type BonusScopeType = 'DAY' | 'WEEK';

export type TombstoneEntityType =
  | 'ORDER'
  | 'DAILY_NOTE'
  | 'BONUS'
  | 'MANUAL_HOLIDAY'
  | 'WALLET_MOVEMENT'
  | 'RECEIVED_PAYMENT';

export type WalletMovementType = 'INGRESO' | 'RETIRO' | 'AJUSTE';

export type WithdrawalStatus = 'EN_CAMINO' | 'RECIBIDO';

export type WithdrawalDiscountType = 'NONE' | 'PERCENTAGE' | 'FIXED_AMOUNT' | 'FREE';

export type PaymentComparisonStatus = 'NO_ORDERS' | 'INCOMPLETE' | 'COMPLETE' | 'OVERPAID';

export interface OrderEntity {
  id: number;
  dateIso: string;
  timestampMillis: number;
  orderCode: string;
  skuCount: number;
  note: string;
  shift: ShiftType | null;
  appliedBaseClp: number;
  appliedSkuValueClp: number;
  appliedMinSku: number;
  appliedRetentionPercent: number;
  isHolidayOrWeekend: boolean;
  grossClp: number;
  estimatedRetentionClp: number;
  estimatedNetClp: number;
  syncId: string;
  updatedAtMillis: number;
}

export interface DailyNoteEntity {
  dateIso: string;
  note: string;
  updatedAtMillis: number;
}

export interface BonusEntity {
  id: number;
  scopeType: BonusScopeType;
  targetKey: string;
  title: string;
  amountClp: number;
  isGross: boolean;
  note: string;
  createdAtMillis: number;
  syncId: string;
  updatedAtMillis: number;
}

export interface ManualHolidayEntity {
  dateIso: string;
  isHoliday: boolean;
  label: string;
  updatedAtMillis: number;
}

export interface SyncTombstoneEntity {
  entityType: TombstoneEntityType;
  syncId: string;
  deletedAtMillis: number;
}

export interface WalletMovementEntity {
  id: number;
  syncId: string;
  type: WalletMovementType;
  amountClp: number;
  timestampMillis: number;
  linkedPaymentSyncId: string | null;
  discountClp: number;
  netAmountClp: number;
  withdrawalStatus?: WithdrawalStatus | null;
  receivedAmountClp?: number | null;
  receivedDifferenceClp?: number | null;
  receivedAtMillis?: number | null;
  deliveryDurationMillis?: number | null;
  updatedAtMillis: number;
}

export interface ReceivedPaymentEntity {
  id: number;
  syncId: string;
  amountClp: number;
  timestampMillis: number;
  dateIso: string;
  note: string;
  updatedAtMillis: number;
}

export interface TariffConfig {
  weekdayBaseClp: number;
  weekendHolidayBaseClp: number;
  skuValueClp: number;
  minSkuCount: number;
  retentionPercent: number;
  paymentPeriodType: PaymentPeriodType;
  wizardCompleted: boolean;
  lastBackupMillis: number | null;
  preferGrossProminent: boolean;
  updatedAtMillis: number;
}

export interface SyncPrefs {
  syncedUserUid: string | null;
  lastCloudSyncMillis: number | null;
}

export interface OrderFormDraft {
  shift: ShiftType | null;
  orderCode: string;
  skuText: string;
  note: string;
}

export interface DaySummary {
  dateIso: string;
  orders: OrderEntity[];
  dayBonuses: BonusEntity[];
  dailyNote: DailyNoteEntity | null;
  holidayName: string | null;
  isHolidayOrWeekend: boolean;
  orderCount: number;
  totalSkus: number;
  ordersGrossClp: number;
  grossBonusesClp: number;
  directNetBonusesClp: number;
  totalBonusesClp: number;
  totalGrossClp: number;
  retentionClp: number;
  retentionPercentUsed: number;
  totalNetClp: number;
  avgNetPerOrderClp: number;
}

export interface WeekSummary {
  mondayIso: string;
  sundayIso: string;
  days: DaySummary[];
  weekBonuses: BonusEntity[];
  allBonuses: BonusEntity[];
  orderCount: number;
  totalSkus: number;
  workedDaysCount: number;
  ordersGrossClp: number;
  totalBonusesClp: number;
  totalGrossClp: number;
  retentionClp: number;
  retentionPercentUsed: number;
  totalNetClp: number;
  avgNetPerWorkedDayClp: number;
  progressDaysElapsed: number;
}

export interface PaymentCycleSummary {
  periodType: PaymentPeriodType;
  startIso: string;
  endIso: string;
  subtitle: string;
  orderCount: number;
  totalSkus: number;
  workedDaysCount: number;
  ordersGrossClp: number;
  grossBonusesClp: number;
  directNetBonusesClp: number;
  totalBonusesClp: number;
  grossClp: number;
  retentionClp: number;
  retentionPercentUsed: number;
  netClp: number;
  avgNetPerWorkedDayClp: number;
  avgNetPerOrderClp: number;
}

export interface WeekdayAverageStat {
  dayOfWeekIso: number; // 1..7
  shortLabel: string;
  workedDays: number;
  avgNetClp: number | null;
}

export interface ShiftAverageStat {
  shift: ShiftType;
  orderCount: number;
  workedDays: number;
  avgNetPerDayClp: number | null;
}

export interface StatsOverview {
  weekdayAverages: WeekdayAverageStat[];
  shiftAverages: ShiftAverageStat[];
  bestDayRecord: { netClp: number; dateIso: string } | null;
  mostOrdersDayRecord: { orderCount: number; dateIso: string } | null;
  highestSkuOrderRecord: { skuCount: number; dateIso: string; orderCode: string } | null;
}

export type ReceiptScanState =
  | { status: 'idle' }
  | { status: 'loading'; message: string; attempt: number }
  | { status: 'success'; products: string[]; orderCode: string; skuCount: number }
  | { status: 'error'; message: string; canRetry: boolean };

export type SyncPhase =
  | 'DISABLED'
  | 'CHECKING'
  | 'SYNCING'
  | 'AWAITING_CONFIRMATION'
  | 'SYNCED'
  | 'OFFLINE'
  | 'ERROR';

export interface SyncMergeConflictSummary {
  uploadCount: number;
  insertLocalCount: number;
  overwriteLocalCount: number;
  deleteLocalCount: number;
  tariffWillOverwriteLocal: boolean;
}

export interface SyncStatusState {
  phase: SyncPhase;
  userUid: string | null;
  userEmail: string | null;
  userName: string | null;
  lastCloudSyncMillis: number | null;
  statusDetail: string | null;
  errorMessage: string | null;
  pendingConflict: SyncMergeConflictSummary | null;
}

export const DEFAULT_TARIFF_CONFIG: TariffConfig = {
  weekdayBaseClp: 1500,
  weekendHolidayBaseClp: 2000,
  skuValueClp: 100,
  minSkuCount: 1,
  retentionPercent: 15.25,
  paymentPeriodType: 'WEEKLY_MONDAY',
  wizardCompleted: false,
  lastBackupMillis: null,
  preferGrossProminent: false,
  updatedAtMillis: 0,
};

export const DEFAULT_ORDER_FORM_DRAFT: OrderFormDraft = {
  shift: null,
  orderCode: '',
  skuText: '',
  note: '',
};
