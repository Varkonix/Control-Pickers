import {
  getRedirectResult,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
  type UserCredential,
} from 'firebase/auth';
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  dbApplyCloudSyncMutations,
  loadAllLocalData,
  loadSyncPrefs,
  saveSyncPrefs,
  saveTariffConfig,
} from '../storage/localDb';
import type {
  BonusEntity,
  DailyNoteEntity,
  ManualHolidayEntity,
  OrderEntity,
  ReceivedPaymentEntity,
  ShiftType,
  SyncMergeConflictSummary,
  SyncTombstoneEntity,
  TariffConfig,
  TombstoneEntityType,
  WalletMovementEntity,
  WalletMovementType,
  WithdrawalStatus,
} from '../types/models';
import {
  auth,
  authPersistenceReady,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebaseApp';

const AUTH_REDIRECT_PENDING_KEY = 'control_pickers_auth_redirect_pending';
const AUTH_REDIRECT_TTL_MS = 5 * 60 * 1000;
let initialRedirectPromise: Promise<UserCredential | null> | null = null;

export function hasPendingAuthRedirect(): boolean {
  try {
    const raw = sessionStorage.getItem(AUTH_REDIRECT_PENDING_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || Date.now() - ts > AUTH_REDIRECT_TTL_MS) {
      sessionStorage.removeItem(AUTH_REDIRECT_PENDING_KEY);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function setPendingAuthRedirect(): void {
  try {
    sessionStorage.setItem(AUTH_REDIRECT_PENDING_KEY, String(Date.now()));
  } catch {
    // ignore storage errors
  }
}

function clearPendingAuthRedirect(): void {
  try {
    sessionStorage.removeItem(AUTH_REDIRECT_PENDING_KEY);
  } catch {
    // ignore storage errors
  }
}

function formatAuthErrorMessage(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  switch (code) {
    case 'auth/unauthorized-domain':
      return 'Este dominio no está autorizado en Firebase Auth para iniciar sesión con Google.';
    case 'auth/operation-not-allowed':
      return 'El inicio de sesión con Google no está habilitado en Firebase.';
    case 'auth/network-request-failed':
      return 'Sin conexión a internet al intentar iniciar sesión con Google.';
    case 'auth/web-storage-unsupported':
      return 'El navegador bloqueó el almacenamiento necesario para completar el inicio de sesión.';
    case 'auth/user-cancelled':
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/redirect-cancelled-by-user':
      return 'Inicio de sesión con Google cancelado.';
    case 'auth/popup-blocked':
      return 'El navegador bloqueó la ventana emergente de Google. Permite las ventanas emergentes e intenta nuevamente.';
    default:
      return err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.';
  }
}

function isNotFoundError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '')
      : '';
  return code === 'not-found' || (err instanceof Error && err.message.includes('No document to update'));
}

interface RemoteOrderDoc {
  syncId: string;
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
  holidayOrWeekend: boolean;
  grossClp: number;
  estimatedRetentionClp: number;
  estimatedNetClp: number;
  updatedAtMillis: number;
  deleted: boolean;
}

interface RemoteDailyNoteDoc {
  dateIso: string;
  note: string;
  updatedAtMillis: number;
  deleted: boolean;
}

interface RemoteBonusDoc {
  syncId: string;
  scopeType: 'DAY' | 'WEEK';
  targetKey: string;
  title: string;
  amountClp: number;
  gross: boolean;
  note: string;
  createdAtMillis: number;
  updatedAtMillis: number;
  deleted: boolean;
}

interface RemoteManualHolidayDoc {
  dateIso: string;
  holiday: boolean;
  label: string;
  updatedAtMillis: number;
  deleted: boolean;
}

interface RemoteTariffDoc {
  weekdayBaseClp: number;
  weekendHolidayBaseClp: number;
  skuValueClp: number;
  minSkuCount: number;
  retentionPercent: number;
  paymentPeriodType: 'WEEKLY_MONDAY' | 'BIWEEKLY_1_15_16_END' | 'MONTHLY_1';
  wizardCompleted: boolean;
  preferGrossProminent: boolean;
  updatedAtMillis: number;
}

interface RemoteWalletMovementDoc {
  syncId: string;
  type: WalletMovementType;
  amountClp: number;
  timestampMillis: number;
  linkedPaymentSyncId: string | null;
  discountClp: number;
  netAmountClp: number;
  withdrawalStatus: WithdrawalStatus | null;
  receivedAmountClp: number | null;
  receivedDifferenceClp: number | null;
  receivedAtMillis: number | null;
  deliveryDurationMillis: number | null;
  updatedAtMillis: number;
  deleted: boolean;
}

interface RemoteReceivedPaymentDoc {
  syncId: string;
  amountClp: number;
  timestampMillis: number;
  dateIso: string;
  note: string;
  updatedAtMillis: number;
  deleted: boolean;
}

interface SyncMergePlan {
  summary: SyncMergeConflictSummary;
  upsertOrders: Array<Omit<OrderEntity, 'id'> & { id?: number }>;
  deleteOrderIds: number[];
  upsertNotes: DailyNoteEntity[];
  deleteNoteDates: string[];
  upsertBonuses: Array<Omit<BonusEntity, 'id'> & { id?: number }>;
  deleteBonusIds: number[];
  upsertHolidays: ManualHolidayEntity[];
  deleteHolidayDates: string[];
  upsertWalletMovements: Array<Omit<WalletMovementEntity, 'id'> & { id?: number }>;
  deleteWalletMovementIds: number[];
  upsertReceivedPayments: Array<Omit<ReceivedPaymentEntity, 'id'> & { id?: number }>;
  deleteReceivedPaymentIds: number[];
  putTombstones: SyncTombstoneEntity[];
  deleteTombstones: Array<{ entityType: TombstoneEntityType; syncId: string }>;
  newTariffConfig: TariffConfig | null;
  cloudUploads: Array<
    | { kind: 'ORDER'; order: OrderEntity; deleted: boolean }
    | { kind: 'DAILY_NOTE'; note: DailyNoteEntity; deleted: boolean }
    | { kind: 'BONUS'; bonus: BonusEntity; deleted: boolean }
    | { kind: 'MANUAL_HOLIDAY'; holiday: ManualHolidayEntity; deleted: boolean }
    | { kind: 'WALLET_MOVEMENT'; movement: WalletMovementEntity; deleted: boolean }
    | { kind: 'RECEIVED_PAYMENT'; payment: ReceivedPaymentEntity; deleted: boolean }
    | { kind: 'TARIFF'; tariff: TariffConfig }
  >;
}

function orderCoreDiffers(local: OrderEntity, remote: RemoteOrderDoc): boolean {
  return (
    local.dateIso !== remote.dateIso ||
    local.timestampMillis !== remote.timestampMillis ||
    local.orderCode !== remote.orderCode ||
    local.skuCount !== remote.skuCount ||
    local.note !== remote.note ||
    local.shift !== remote.shift ||
    local.appliedBaseClp !== remote.appliedBaseClp ||
    local.appliedSkuValueClp !== remote.appliedSkuValueClp ||
    local.appliedMinSku !== remote.appliedMinSku ||
    Math.abs(local.appliedRetentionPercent - remote.appliedRetentionPercent) > 0.0001 ||
    local.isHolidayOrWeekend !== remote.holidayOrWeekend ||
    local.grossClp !== remote.grossClp ||
    local.estimatedRetentionClp !== remote.estimatedRetentionClp ||
    local.estimatedNetClp !== remote.estimatedNetClp
  );
}

function bonusCoreDiffers(local: BonusEntity, remote: RemoteBonusDoc): boolean {
  return (
    local.scopeType !== remote.scopeType ||
    local.targetKey !== remote.targetKey ||
    local.title !== remote.title ||
    local.amountClp !== remote.amountClp ||
    local.isGross !== remote.gross ||
    local.note !== remote.note
  );
}

function tariffDiffers(local: TariffConfig, remote: RemoteTariffDoc): boolean {
  return (
    local.weekdayBaseClp !== remote.weekdayBaseClp ||
    local.weekendHolidayBaseClp !== remote.weekendHolidayBaseClp ||
    local.skuValueClp !== remote.skuValueClp ||
    local.minSkuCount !== remote.minSkuCount ||
    Math.abs(local.retentionPercent - remote.retentionPercent) > 0.0001 ||
    local.paymentPeriodType !== remote.paymentPeriodType ||
    local.wizardCompleted !== remote.wizardCompleted ||
    local.preferGrossProminent !== remote.preferGrossProminent
  );
}

function parseRemoteWalletMovement(
  syncId: string,
  data: Record<string, unknown>
): RemoteWalletMovementDoc {
  const type: WalletMovementType =
    data.type === 'RETIRO' || data.type === 'AJUSTE' ? data.type : 'INGRESO';
  const rawAmt = Math.round(Number(data.amountClp ?? (type === 'AJUSTE' ? 0 : 1)));
  const amountClp = type === 'AJUSTE' ? rawAmt : Math.max(1, rawAmt);
  const discountClp =
    type === 'RETIRO'
      ? Math.min(amountClp, Math.max(0, Math.round(Number(data.discountClp ?? 0))))
      : 0;
  const netAmountClp =
    type === 'RETIRO'
      ? typeof data.netAmountClp === 'number'
        ? Math.min(amountClp, Math.max(0, Math.round(data.netAmountClp)))
        : Math.max(0, amountClp - discountClp)
      : 0;
  const linkedPaymentSyncId =
    typeof data.linkedPaymentSyncId === 'string' && data.linkedPaymentSyncId.trim().length > 0
      ? data.linkedPaymentSyncId.trim().slice(0, 128)
      : null;

  const withdrawalStatus: WithdrawalStatus | null =
    data.withdrawalStatus === 'EN_CAMINO' || data.withdrawalStatus === 'RECIBIDO'
      ? data.withdrawalStatus
      : null;
  const receivedAmountClp =
    typeof data.receivedAmountClp === 'number' && Number.isFinite(data.receivedAmountClp)
      ? Math.max(0, Math.round(data.receivedAmountClp))
      : null;
  const receivedDifferenceClp =
    typeof data.receivedDifferenceClp === 'number' && Number.isFinite(data.receivedDifferenceClp)
      ? Math.round(data.receivedDifferenceClp)
      : null;
  const receivedAtMillis =
    typeof data.receivedAtMillis === 'number' && Number.isFinite(data.receivedAtMillis)
      ? Math.max(0, Math.round(data.receivedAtMillis))
      : null;
  const deliveryDurationMillis =
    typeof data.deliveryDurationMillis === 'number' && Number.isFinite(data.deliveryDurationMillis)
      ? Math.round(data.deliveryDurationMillis)
      : null;

  return {
    syncId,
    type,
    amountClp,
    timestampMillis: Math.max(0, Math.round(Number(data.timestampMillis ?? 0))),
    linkedPaymentSyncId,
    discountClp,
    netAmountClp,
    withdrawalStatus,
    receivedAmountClp,
    receivedDifferenceClp,
    receivedAtMillis,
    deliveryDurationMillis,
    updatedAtMillis: Math.max(0, Math.round(Number(data.updatedAtMillis ?? 0))),
    deleted: Boolean(data.deleted),
  };
}

function parseRemoteReceivedPayment(
  syncId: string,
  data: Record<string, unknown>
): RemoteReceivedPaymentDoc {
  return {
    syncId,
    amountClp: Math.max(1, Math.round(Number(data.amountClp ?? 1))),
    timestampMillis: Math.max(0, Math.round(Number(data.timestampMillis ?? 0))),
    dateIso: String(data.dateIso ?? '').slice(0, 20),
    note: String(data.note ?? '').slice(0, 300),
    updatedAtMillis: Math.max(0, Math.round(Number(data.updatedAtMillis ?? 0))),
    deleted: Boolean(data.deleted),
  };
}

function walletMovementCoreDiffers(
  local: WalletMovementEntity,
  remote: RemoteWalletMovementDoc
): boolean {
  const localLinked = local.linkedPaymentSyncId?.trim() || null;
  const remoteLinked = remote.linkedPaymentSyncId?.trim() || null;
  const localDisc = local.type === 'RETIRO' ? local.discountClp : 0;
  const remoteDisc = remote.type === 'RETIRO' ? remote.discountClp : 0;
  const localNet = local.type === 'RETIRO' ? local.netAmountClp : 0;
  const remoteNet = remote.type === 'RETIRO' ? remote.netAmountClp : 0;
  return (
    local.type !== remote.type ||
    local.amountClp !== remote.amountClp ||
    local.timestampMillis !== remote.timestampMillis ||
    localLinked !== remoteLinked ||
    localDisc !== remoteDisc ||
    localNet !== remoteNet ||
    (local.withdrawalStatus ?? null) !== (remote.withdrawalStatus ?? null) ||
    (local.receivedAmountClp ?? null) !== (remote.receivedAmountClp ?? null) ||
    (local.receivedDifferenceClp ?? null) !== (remote.receivedDifferenceClp ?? null) ||
    (local.receivedAtMillis ?? null) !== (remote.receivedAtMillis ?? null) ||
    (local.deliveryDurationMillis ?? null) !== (remote.deliveryDurationMillis ?? null)
  );
}

function receivedPaymentCoreDiffers(
  local: ReceivedPaymentEntity,
  remote: RemoteReceivedPaymentDoc
): boolean {
  return (
    local.amountClp !== remote.amountClp ||
    local.timestampMillis !== remote.timestampMillis ||
    local.dateIso !== remote.dateIso ||
    local.note !== remote.note
  );
}

function toOrderCreatePayload(order: OrderEntity, deleted: boolean) {
  const base: Record<string, unknown> = {
    dateIso: order.dateIso,
    timestampMillis: Math.max(0, Math.round(order.timestampMillis)),
    orderCode: order.orderCode.slice(0, 100),
    skuCount: Math.min(100000, Math.max(1, Math.round(order.skuCount))),
    note: order.note.slice(0, 1000),
    appliedBaseClp: Math.max(0, Math.round(order.appliedBaseClp)),
    appliedSkuValueClp: Math.max(0, Math.round(order.appliedSkuValueClp)),
    appliedMinSku: Math.max(1, Math.round(order.appliedMinSku)),
    appliedRetentionPercent: Math.min(100, Math.max(0, order.appliedRetentionPercent)),
    holidayOrWeekend: Boolean(order.isHolidayOrWeekend),
    grossClp: Math.max(0, Math.round(order.grossClp)),
    estimatedRetentionClp: Math.max(0, Math.round(order.estimatedRetentionClp)),
    estimatedNetClp: Math.round(order.estimatedNetClp),
    updatedAtMillis: Math.max(0, Math.round(order.updatedAtMillis)),
    deleted,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (order.shift) {
    base.shift = order.shift;
  }
  return base;
}

function toOrderUpdatePayload(order: OrderEntity, deleted: boolean) {
  const base: Record<string, unknown> = {
    dateIso: order.dateIso,
    timestampMillis: Math.max(0, Math.round(order.timestampMillis)),
    orderCode: order.orderCode.slice(0, 100),
    skuCount: Math.min(100000, Math.max(1, Math.round(order.skuCount))),
    note: order.note.slice(0, 1000),
    shift: order.shift ?? deleteField(),
    appliedBaseClp: Math.max(0, Math.round(order.appliedBaseClp)),
    appliedSkuValueClp: Math.max(0, Math.round(order.appliedSkuValueClp)),
    appliedMinSku: Math.max(1, Math.round(order.appliedMinSku)),
    appliedRetentionPercent: Math.min(100, Math.max(0, order.appliedRetentionPercent)),
    holidayOrWeekend: Boolean(order.isHolidayOrWeekend),
    grossClp: Math.max(0, Math.round(order.grossClp)),
    estimatedRetentionClp: Math.max(0, Math.round(order.estimatedRetentionClp)),
    estimatedNetClp: Math.round(order.estimatedNetClp),
    updatedAtMillis: Math.max(0, Math.round(order.updatedAtMillis)),
    deleted,
    updatedAt: serverTimestamp(),
  };
  return base;
}

function toDailyNotePayload(note: DailyNoteEntity, deleted: boolean) {
  return {
    dateIso: note.dateIso,
    note: note.note.slice(0, 2000),
    updatedAtMillis: Math.max(0, Math.round(note.updatedAtMillis)),
    deleted,
    updatedAt: serverTimestamp(),
  };
}

function toBonusCreatePayload(bonus: BonusEntity, deleted: boolean) {
  return {
    scopeType: bonus.scopeType,
    targetKey: bonus.targetKey.slice(0, 20),
    title: bonus.title.trim().slice(0, 150) || 'Bono',
    amountClp: Math.max(0, Math.round(bonus.amountClp)),
    gross: Boolean(bonus.isGross),
    note: bonus.note.slice(0, 1000),
    createdAtMillis: Math.max(0, Math.round(bonus.createdAtMillis)),
    updatedAtMillis: Math.max(0, Math.round(bonus.updatedAtMillis)),
    deleted,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toBonusUpdatePayload(bonus: BonusEntity, deleted: boolean) {
  return {
    scopeType: bonus.scopeType,
    targetKey: bonus.targetKey.slice(0, 20),
    title: bonus.title.trim().slice(0, 150) || 'Bono',
    amountClp: Math.max(0, Math.round(bonus.amountClp)),
    gross: Boolean(bonus.isGross),
    note: bonus.note.slice(0, 1000),
    updatedAtMillis: Math.max(0, Math.round(bonus.updatedAtMillis)),
    deleted,
    updatedAt: serverTimestamp(),
  };
}

function toManualHolidayPayload(h: ManualHolidayEntity, deleted: boolean) {
  return {
    dateIso: h.dateIso,
    holiday: Boolean(h.isHoliday),
    label: (h.label || 'Feriado especial').slice(0, 150),
    updatedAtMillis: Math.max(0, Math.round(h.updatedAtMillis)),
    deleted,
    updatedAt: serverTimestamp(),
  };
}

function toTariffPayload(t: TariffConfig) {
  return {
    weekdayBaseClp: Math.max(0, Math.round(t.weekdayBaseClp)),
    weekendHolidayBaseClp: Math.max(0, Math.round(t.weekendHolidayBaseClp)),
    skuValueClp: Math.max(0, Math.round(t.skuValueClp)),
    minSkuCount: Math.max(1, Math.round(t.minSkuCount)),
    retentionPercent: Math.min(100, Math.max(0, t.retentionPercent)),
    paymentPeriodType: t.paymentPeriodType,
    wizardCompleted: Boolean(t.wizardCompleted),
    preferGrossProminent: Boolean(t.preferGrossProminent),
    updatedAtMillis: Math.max(0, Math.round(t.updatedAtMillis)),
    updatedAt: serverTimestamp(),
  };
}

function toWalletMovementCreatePayload(m: WalletMovementEntity, deleted: boolean) {
  const amt =
    m.type === 'AJUSTE' ? Math.round(m.amountClp) : Math.max(1, Math.round(m.amountClp));
  const payload: Record<string, unknown> = {
    type: m.type,
    amountClp: amt,
    timestampMillis: Math.max(0, Math.round(m.timestampMillis)),
    updatedAtMillis: Math.max(0, Math.round(m.updatedAtMillis)),
    deleted,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  const linked = m.linkedPaymentSyncId?.trim();
  if (linked) {
    payload.linkedPaymentSyncId = linked.slice(0, 128);
  }
  if (m.type === 'RETIRO') {
    const disc = Math.min(amt, Math.max(0, Math.round(m.discountClp)));
    const net = Math.min(amt, Math.max(0, Math.round(m.netAmountClp ?? amt - disc)));
    payload.discountClp = disc;
    payload.netAmountClp = net;
  }
  if (m.withdrawalStatus === 'EN_CAMINO' || m.withdrawalStatus === 'RECIBIDO') {
    payload.withdrawalStatus = m.withdrawalStatus;
  }
  if (typeof m.receivedAmountClp === 'number' && Number.isFinite(m.receivedAmountClp)) {
    payload.receivedAmountClp = Math.max(0, Math.round(m.receivedAmountClp));
  }
  if (typeof m.receivedDifferenceClp === 'number' && Number.isFinite(m.receivedDifferenceClp)) {
    payload.receivedDifferenceClp = Math.round(m.receivedDifferenceClp);
  }
  if (typeof m.receivedAtMillis === 'number' && Number.isFinite(m.receivedAtMillis)) {
    payload.receivedAtMillis = Math.max(0, Math.round(m.receivedAtMillis));
  }
  if (typeof m.deliveryDurationMillis === 'number' && Number.isFinite(m.deliveryDurationMillis)) {
    payload.deliveryDurationMillis = Math.round(m.deliveryDurationMillis);
  }
  return payload;
}

function toWalletMovementUpdatePayload(m: WalletMovementEntity, deleted: boolean) {
  const amt =
    m.type === 'AJUSTE' ? Math.round(m.amountClp) : Math.max(1, Math.round(m.amountClp));
  const linked = m.linkedPaymentSyncId?.trim();
  const isRetiro = m.type === 'RETIRO';
  const disc = isRetiro ? Math.min(amt, Math.max(0, Math.round(m.discountClp))) : 0;
  const net = isRetiro ? Math.min(amt, Math.max(0, Math.round(m.netAmountClp ?? amt - disc))) : 0;

  return {
    type: m.type,
    amountClp: amt,
    timestampMillis: Math.max(0, Math.round(m.timestampMillis)),
    linkedPaymentSyncId: linked ? linked.slice(0, 128) : deleteField(),
    discountClp: isRetiro ? disc : deleteField(),
    netAmountClp: isRetiro ? net : deleteField(),
    withdrawalStatus:
      m.withdrawalStatus === 'EN_CAMINO' || m.withdrawalStatus === 'RECIBIDO'
        ? m.withdrawalStatus
        : deleteField(),
    receivedAmountClp:
      typeof m.receivedAmountClp === 'number' && Number.isFinite(m.receivedAmountClp)
        ? Math.max(0, Math.round(m.receivedAmountClp))
        : deleteField(),
    receivedDifferenceClp:
      typeof m.receivedDifferenceClp === 'number' && Number.isFinite(m.receivedDifferenceClp)
        ? Math.round(m.receivedDifferenceClp)
        : deleteField(),
    receivedAtMillis:
      typeof m.receivedAtMillis === 'number' && Number.isFinite(m.receivedAtMillis)
        ? Math.max(0, Math.round(m.receivedAtMillis))
        : deleteField(),
    deliveryDurationMillis:
      typeof m.deliveryDurationMillis === 'number' && Number.isFinite(m.deliveryDurationMillis)
        ? Math.round(m.deliveryDurationMillis)
        : deleteField(),
    updatedAtMillis: Math.max(0, Math.round(m.updatedAtMillis)),
    deleted,
    updatedAt: serverTimestamp(),
  };
}

function toReceivedPaymentCreatePayload(p: ReceivedPaymentEntity, deleted: boolean) {
  return {
    amountClp: Math.max(1, Math.round(p.amountClp)),
    timestampMillis: Math.max(0, Math.round(p.timestampMillis)),
    dateIso: p.dateIso.slice(0, 20),
    note: p.note.slice(0, 300),
    updatedAtMillis: Math.max(0, Math.round(p.updatedAtMillis)),
    deleted,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

function toReceivedPaymentUpdatePayload(p: ReceivedPaymentEntity, deleted: boolean) {
  return {
    amountClp: Math.max(1, Math.round(p.amountClp)),
    timestampMillis: Math.max(0, Math.round(p.timestampMillis)),
    dateIso: p.dateIso.slice(0, 20),
    note: p.note.slice(0, 300),
    updatedAtMillis: Math.max(0, Math.round(p.updatedAtMillis)),
    deleted,
    updatedAt: serverTimestamp(),
  };
}

export class CloudSyncManager {
  private unsubs: Unsubscribe[] = [];
  private onlineListener: (() => void) | null = null;
  private knownRemoteOrders = new Set<string>();
  private knownRemoteNotes = new Set<string>();
  private knownRemoteBonuses = new Set<string>();
  private knownRemoteHolidays = new Set<string>();
  private knownRemoteWalletMovements = new Set<string>();
  private knownRemoteReceivedPayments = new Set<string>();
  private knownRemoteTariff = false;

  private pendingPlan: SyncMergePlan | null = null;
  private pendingUid: string | null = null;
  private mutexChain: Promise<unknown> = Promise.resolve();
  private onDataChanged: () => Promise<void>;
  private onStatusChanged: (patch: {
    phase?: 'DISABLED' | 'CHECKING' | 'SYNCING' | 'AWAITING_CONFIRMATION' | 'SYNCED' | 'OFFLINE' | 'ERROR';
    statusDetail?: string | null;
    errorMessage?: string | null;
    lastCloudSyncMillis?: number | null;
    pendingConflict?: SyncMergeConflictSummary | null;
  }) => void;

  constructor(
    onDataChanged: () => Promise<void>,
    onStatusChanged: (patch: {
      phase?: 'DISABLED' | 'CHECKING' | 'SYNCING' | 'AWAITING_CONFIRMATION' | 'SYNCED' | 'OFFLINE' | 'ERROR';
      statusDetail?: string | null;
      errorMessage?: string | null;
      lastCloudSyncMillis?: number | null;
      pendingConflict?: SyncMergeConflictSummary | null;
    }) => void
  ) {
    this.onDataChanged = onDataChanged;
    this.onStatusChanged = onStatusChanged;
  }

  private withMutex<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.mutexChain.then(fn, fn);
    this.mutexChain = next.catch(() => undefined);
    return next;
  }

  stopListeners(): void {
    for (const u of this.unsubs) {
      try {
        u();
      } catch {
        // ignore
      }
    }
    this.unsubs = [];
    if (this.onlineListener && typeof window !== 'undefined') {
      window.removeEventListener('online', this.onlineListener);
      this.onlineListener = null;
    }
    this.pendingPlan = null;
    this.pendingUid = null;
  }

  async signInWithGoogle(): Promise<void> {
    try {
      await authPersistenceReady;
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      if (
        code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment'
      ) {
        setPendingAuthRedirect();
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          clearPendingAuthRedirect();
          throw new Error(formatAuthErrorMessage(redirectErr));
        }
      }
      throw new Error(formatAuthErrorMessage(err));
    }
  }

  async resolveRedirectResult(): Promise<{ user: User | null; wasPending: boolean }> {
    const wasPending = hasPendingAuthRedirect();
    try {
      await authPersistenceReady;
      if (!initialRedirectPromise) {
        initialRedirectPromise = getRedirectResult(auth);
      }
      const result = await initialRedirectPromise;
      await auth.authStateReady();
      clearPendingAuthRedirect();
      return { user: result?.user ?? auth.currentUser ?? null, wasPending };
    } catch (err) {
      initialRedirectPromise = null;
      clearPendingAuthRedirect();
      throw new Error(formatAuthErrorMessage(err));
    }
  }

  async signOutUser(): Promise<void> {
    initialRedirectPromise = null;
    clearPendingAuthRedirect();
    this.stopListeners();
    this.knownRemoteOrders.clear();
    this.knownRemoteNotes.clear();
    this.knownRemoteBonuses.clear();
    this.knownRemoteHolidays.clear();
    this.knownRemoteWalletMovements.clear();
    this.knownRemoteReceivedPayments.clear();
    this.knownRemoteTariff = false;
    await signOut(auth);
    this.onStatusChanged({
      phase: 'DISABLED',
      statusDetail: null,
      errorMessage: null,
      pendingConflict: null,
    });
  }

  async runInitialSync(uid: string): Promise<void> {
    this.stopListeners();
    this.onStatusChanged({
      phase: 'CHECKING',
      statusDetail: 'Verificando cambios en la nube...',
      errorMessage: null,
      pendingConflict: null,
    });

    try {
      const [
        ordersSnap,
        notesSnap,
        bonusesSnap,
        holidaysSnap,
        walletSnap,
        paymentsSnap,
        tariffSnap,
      ] = await Promise.all([
        getDocs(collection(db, `users/${uid}/orders`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.LIST, `users/${uid}/orders`);
        }),
        getDocs(collection(db, `users/${uid}/daily_notes`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.LIST, `users/${uid}/daily_notes`);
        }),
        getDocs(collection(db, `users/${uid}/bonuses`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.LIST, `users/${uid}/bonuses`);
        }),
        getDocs(collection(db, `users/${uid}/manual_holidays`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.LIST, `users/${uid}/manual_holidays`);
        }),
        getDocs(collection(db, `users/${uid}/wallet_movements`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.LIST, `users/${uid}/wallet_movements`);
        }),
        getDocs(collection(db, `users/${uid}/received_payments`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.LIST, `users/${uid}/received_payments`);
        }),
        getDoc(doc(db, `users/${uid}/settings/tariff_config`)).catch((e) => {
          if (e instanceof Error && (e.message.includes('offline') || e.message.includes('UNAVAILABLE'))) {
            throw new Error('OFFLINE_INIT');
          }
          return handleFirestoreError(e, OperationType.GET, `users/${uid}/settings/tariff_config`);
        }),
      ]);

      this.knownRemoteOrders.clear();
      this.knownRemoteNotes.clear();
      this.knownRemoteBonuses.clear();
      this.knownRemoteHolidays.clear();
      this.knownRemoteWalletMovements.clear();
      this.knownRemoteReceivedPayments.clear();
      this.knownRemoteTariff = tariffSnap.exists();

      const remoteOrders = new Map<string, RemoteOrderDoc>();
      for (const d of ordersSnap.docs) {
        this.knownRemoteOrders.add(d.id);
        const data = d.data();
        remoteOrders.set(d.id, {
          syncId: d.id,
          dateIso: String(data.dateIso ?? ''),
          timestampMillis: Number(data.timestampMillis ?? 0),
          orderCode: String(data.orderCode ?? ''),
          skuCount: Number(data.skuCount ?? 1),
          note: String(data.note ?? ''),
          shift: data.shift === 'AM' || data.shift === 'PM' || data.shift === 'FULL' ? data.shift : null,
          appliedBaseClp: Number(data.appliedBaseClp ?? 0),
          appliedSkuValueClp: Number(data.appliedSkuValueClp ?? 0),
          appliedMinSku: Number(data.appliedMinSku ?? 1),
          appliedRetentionPercent: Number(data.appliedRetentionPercent ?? 15.25),
          holidayOrWeekend: Boolean(data.holidayOrWeekend),
          grossClp: Number(data.grossClp ?? 0),
          estimatedRetentionClp: Number(data.estimatedRetentionClp ?? 0),
          estimatedNetClp: Number(data.estimatedNetClp ?? 0),
          updatedAtMillis: Number(data.updatedAtMillis ?? 0),
          deleted: Boolean(data.deleted),
        });
      }

      const remoteNotes = new Map<string, RemoteDailyNoteDoc>();
      for (const d of notesSnap.docs) {
        this.knownRemoteNotes.add(d.id);
        const data = d.data();
        remoteNotes.set(d.id, {
          dateIso: d.id,
          note: String(data.note ?? ''),
          updatedAtMillis: Number(data.updatedAtMillis ?? 0),
          deleted: Boolean(data.deleted),
        });
      }

      const remoteBonuses = new Map<string, RemoteBonusDoc>();
      for (const d of bonusesSnap.docs) {
        this.knownRemoteBonuses.add(d.id);
        const data = d.data();
        remoteBonuses.set(d.id, {
          syncId: d.id,
          scopeType: data.scopeType === 'WEEK' ? 'WEEK' : 'DAY',
          targetKey: String(data.targetKey ?? ''),
          title: String(data.title ?? ''),
          amountClp: Number(data.amountClp ?? 0),
          gross: Boolean(data.gross),
          note: String(data.note ?? ''),
          createdAtMillis: Number(data.createdAtMillis ?? 0),
          updatedAtMillis: Number(data.updatedAtMillis ?? 0),
          deleted: Boolean(data.deleted),
        });
      }

      const remoteHolidays = new Map<string, RemoteManualHolidayDoc>();
      for (const d of holidaysSnap.docs) {
        this.knownRemoteHolidays.add(d.id);
        const data = d.data();
        remoteHolidays.set(d.id, {
          dateIso: d.id,
          holiday: Boolean(data.holiday),
          label: String(data.label ?? 'Feriado especial'),
          updatedAtMillis: Number(data.updatedAtMillis ?? 0),
          deleted: Boolean(data.deleted),
        });
      }

      const remoteTariff: RemoteTariffDoc | null = tariffSnap.exists()
        ? (() => {
            const data = tariffSnap.data();
            return {
              weekdayBaseClp: Number(data.weekdayBaseClp ?? 1500),
              weekendHolidayBaseClp: Number(data.weekendHolidayBaseClp ?? 2000),
              skuValueClp: Number(data.skuValueClp ?? 100),
              minSkuCount: Number(data.minSkuCount ?? 1),
              retentionPercent: Number(data.retentionPercent ?? 15.25),
              paymentPeriodType:
                data.paymentPeriodType === 'BIWEEKLY_1_15_16_END' ||
                data.paymentPeriodType === 'MONTHLY_1'
                  ? data.paymentPeriodType
                  : 'WEEKLY_MONDAY',
              wizardCompleted: Boolean(data.wizardCompleted),
              preferGrossProminent: Boolean(data.preferGrossProminent),
              updatedAtMillis: Number(data.updatedAtMillis ?? 0),
            };
          })()
        : null;

      const remoteWalletMovements = new Map<string, RemoteWalletMovementDoc>();
      for (const d of walletSnap.docs) {
        this.knownRemoteWalletMovements.add(d.id);
        remoteWalletMovements.set(d.id, parseRemoteWalletMovement(d.id, d.data()));
      }

      const remoteReceivedPayments = new Map<string, RemoteReceivedPaymentDoc>();
      for (const d of paymentsSnap.docs) {
        this.knownRemoteReceivedPayments.add(d.id);
        remoteReceivedPayments.set(d.id, parseRemoteReceivedPayment(d.id, d.data()));
      }

      const plan = await this.withMutex(async () => {
        const local = await loadAllLocalData();
        return this.buildMergePlan(local, {
          remoteOrders,
          remoteNotes,
          remoteBonuses,
          remoteHolidays,
          remoteWalletMovements,
          remoteReceivedPayments,
          remoteTariff,
        });
      });

      const syncPrefs = loadSyncPrefs();
      const isFirstLink = syncPrefs.syncedUserUid !== uid;
      const hasDestructiveLocalImpact =
        plan.summary.overwriteLocalCount > 0 ||
        plan.summary.deleteLocalCount > 0 ||
        plan.summary.tariffWillOverwriteLocal;

      if (isFirstLink && hasDestructiveLocalImpact) {
        this.pendingPlan = plan;
        this.pendingUid = uid;
        this.onStatusChanged({
          phase: 'AWAITING_CONFIRMATION',
          statusDetail: 'Esperando confirmación para combinar datos',
          pendingConflict: plan.summary,
        });
        return;
      }

      await this.executeMergePlan(uid, plan);
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'OFFLINE_INIT') {
        const now = loadSyncPrefs().lastCloudSyncMillis;
        this.startRealtimeListeners(uid);
        if (typeof window !== 'undefined') {
          this.onlineListener = () => {
            if (auth.currentUser?.uid === uid) {
              void this.runInitialSync(uid);
            }
          };
          window.addEventListener('online', this.onlineListener, { once: true });
        }
        this.onStatusChanged({
          phase: 'OFFLINE',
          statusDetail: 'Sin internet · Los cambios locales se subirán al reconectar',
          lastCloudSyncMillis: now,
        });
        return;
      }

      const msg = err instanceof Error ? err.message : 'Error al sincronizar con Firebase.';
      this.onStatusChanged({
        phase: 'ERROR',
        statusDetail: 'Error al sincronizar',
        errorMessage: msg,
      });
    }
  }

  async confirmPendingMerge(): Promise<void> {
    if (!this.pendingPlan || !this.pendingUid) return;
    const uid = this.pendingUid;
    const plan = this.pendingPlan;
    this.pendingPlan = null;
    this.pendingUid = null;
    await this.executeMergePlan(uid, plan);
  }

  private buildMergePlan(
    local: Awaited<ReturnType<typeof loadAllLocalData>>,
    remote: {
      remoteOrders: Map<string, RemoteOrderDoc>;
      remoteNotes: Map<string, RemoteDailyNoteDoc>;
      remoteBonuses: Map<string, RemoteBonusDoc>;
      remoteHolidays: Map<string, RemoteManualHolidayDoc>;
      remoteWalletMovements: Map<string, RemoteWalletMovementDoc>;
      remoteReceivedPayments: Map<string, RemoteReceivedPaymentDoc>;
      remoteTariff: RemoteTariffDoc | null;
    }
  ): SyncMergePlan {
    const tombMap = new Map<string, SyncTombstoneEntity>();
    for (const t of local.tombstones) {
      tombMap.set(`${t.entityType}:${t.syncId}`, t);
    }

    const plan: SyncMergePlan = {
      summary: {
        uploadCount: 0,
        insertLocalCount: 0,
        overwriteLocalCount: 0,
        deleteLocalCount: 0,
        tariffWillOverwriteLocal: false,
      },
      upsertOrders: [],
      deleteOrderIds: [],
      upsertNotes: [],
      deleteNoteDates: [],
      upsertBonuses: [],
      deleteBonusIds: [],
      upsertHolidays: [],
      deleteHolidayDates: [],
      upsertWalletMovements: [],
      deleteWalletMovementIds: [],
      upsertReceivedPayments: [],
      deleteReceivedPaymentIds: [],
      putTombstones: [],
      deleteTombstones: [],
      newTariffConfig: null,
      cloudUploads: [],
    };

    // 1. Orders
    const localOrdersBySync = new Map(local.orders.map((o) => [o.syncId, o]));
    for (const lo of local.orders) {
      const ro = remote.remoteOrders.get(lo.syncId);
      if (!ro) {
        plan.cloudUploads.push({ kind: 'ORDER', order: lo, deleted: false });
        plan.summary.uploadCount++;
      } else if (ro.updatedAtMillis > lo.updatedAtMillis) {
        if (ro.deleted) {
          plan.deleteOrderIds.push(lo.id);
          plan.putTombstones.push({
            entityType: 'ORDER',
            syncId: lo.syncId,
            deletedAtMillis: ro.updatedAtMillis,
          });
          plan.summary.deleteLocalCount++;
        } else if (orderCoreDiffers(lo, ro)) {
          plan.upsertOrders.push({
            id: lo.id,
            dateIso: ro.dateIso,
            timestampMillis: ro.timestampMillis,
            orderCode: ro.orderCode,
            skuCount: ro.skuCount,
            note: ro.note,
            shift: ro.shift,
            appliedBaseClp: ro.appliedBaseClp,
            appliedSkuValueClp: ro.appliedSkuValueClp,
            appliedMinSku: ro.appliedMinSku,
            appliedRetentionPercent: ro.appliedRetentionPercent,
            isHolidayOrWeekend: ro.holidayOrWeekend,
            grossClp: ro.grossClp,
            estimatedRetentionClp: ro.estimatedRetentionClp,
            estimatedNetClp: ro.estimatedNetClp,
            syncId: ro.syncId,
            updatedAtMillis: ro.updatedAtMillis,
          });
          plan.summary.overwriteLocalCount++;
        }
      } else if (lo.updatedAtMillis > ro.updatedAtMillis && (ro.deleted || orderCoreDiffers(lo, ro))) {
        plan.cloudUploads.push({ kind: 'ORDER', order: lo, deleted: false });
        plan.summary.uploadCount++;
      }
    }

    for (const [syncId, ro] of remote.remoteOrders.entries()) {
      if (localOrdersBySync.has(syncId)) continue;
      if (ro.deleted) continue;
      const tomb = tombMap.get(`ORDER:${syncId}`);
      if (tomb && tomb.deletedAtMillis >= ro.updatedAtMillis) {
        plan.cloudUploads.push({
          kind: 'ORDER',
          order: {
            id: 0,
            dateIso: ro.dateIso,
            timestampMillis: ro.timestampMillis,
            orderCode: ro.orderCode,
            skuCount: ro.skuCount,
            note: ro.note,
            shift: ro.shift,
            appliedBaseClp: ro.appliedBaseClp,
            appliedSkuValueClp: ro.appliedSkuValueClp,
            appliedMinSku: ro.appliedMinSku,
            appliedRetentionPercent: ro.appliedRetentionPercent,
            isHolidayOrWeekend: ro.holidayOrWeekend,
            grossClp: ro.grossClp,
            estimatedRetentionClp: ro.estimatedRetentionClp,
            estimatedNetClp: ro.estimatedNetClp,
            syncId,
            updatedAtMillis: tomb.deletedAtMillis,
          },
          deleted: true,
        });
        plan.summary.uploadCount++;
      } else {
        if (tomb) {
          plan.deleteTombstones.push({ entityType: 'ORDER', syncId });
        }
        plan.upsertOrders.push({
          dateIso: ro.dateIso,
          timestampMillis: ro.timestampMillis,
          orderCode: ro.orderCode,
          skuCount: ro.skuCount,
          note: ro.note,
          shift: ro.shift,
          appliedBaseClp: ro.appliedBaseClp,
          appliedSkuValueClp: ro.appliedSkuValueClp,
          appliedMinSku: ro.appliedMinSku,
          appliedRetentionPercent: ro.appliedRetentionPercent,
          isHolidayOrWeekend: ro.holidayOrWeekend,
          grossClp: ro.grossClp,
          estimatedRetentionClp: ro.estimatedRetentionClp,
          estimatedNetClp: ro.estimatedNetClp,
          syncId,
          updatedAtMillis: ro.updatedAtMillis,
        });
        plan.summary.insertLocalCount++;
      }
    }

    // 2. Daily notes
    const localNotesByDate = new Map(local.dailyNotes.map((n) => [n.dateIso, n]));
    for (const ln of local.dailyNotes) {
      const rn = remote.remoteNotes.get(ln.dateIso);
      if (!rn) {
        plan.cloudUploads.push({ kind: 'DAILY_NOTE', note: ln, deleted: false });
        plan.summary.uploadCount++;
      } else if (rn.updatedAtMillis > ln.updatedAtMillis) {
        if (rn.deleted) {
          plan.deleteNoteDates.push(ln.dateIso);
          plan.putTombstones.push({
            entityType: 'DAILY_NOTE',
            syncId: ln.dateIso,
            deletedAtMillis: rn.updatedAtMillis,
          });
          plan.summary.deleteLocalCount++;
        } else if (ln.note !== rn.note) {
          plan.upsertNotes.push({
            dateIso: rn.dateIso,
            note: rn.note,
            updatedAtMillis: rn.updatedAtMillis,
          });
          plan.summary.overwriteLocalCount++;
        }
      } else if (ln.updatedAtMillis > rn.updatedAtMillis && (rn.deleted || ln.note !== rn.note)) {
        plan.cloudUploads.push({ kind: 'DAILY_NOTE', note: ln, deleted: false });
        plan.summary.uploadCount++;
      }
    }

    for (const [dateIso, rn] of remote.remoteNotes.entries()) {
      if (localNotesByDate.has(dateIso) || rn.deleted) continue;
      const tomb = tombMap.get(`DAILY_NOTE:${dateIso}`);
      if (tomb && tomb.deletedAtMillis >= rn.updatedAtMillis) {
        plan.cloudUploads.push({
          kind: 'DAILY_NOTE',
          note: { dateIso, note: '', updatedAtMillis: tomb.deletedAtMillis },
          deleted: true,
        });
        plan.summary.uploadCount++;
      } else {
        if (tomb) {
          plan.deleteTombstones.push({ entityType: 'DAILY_NOTE', syncId: dateIso });
        }
        plan.upsertNotes.push({
          dateIso,
          note: rn.note,
          updatedAtMillis: rn.updatedAtMillis,
        });
        plan.summary.insertLocalCount++;
      }
    }

    // 3. Bonuses
    const localBonusesBySync = new Map(local.bonuses.map((b) => [b.syncId, b]));
    for (const lb of local.bonuses) {
      const rb = remote.remoteBonuses.get(lb.syncId);
      if (!rb) {
        plan.cloudUploads.push({ kind: 'BONUS', bonus: lb, deleted: false });
        plan.summary.uploadCount++;
      } else if (rb.updatedAtMillis > lb.updatedAtMillis) {
        if (rb.deleted) {
          plan.deleteBonusIds.push(lb.id);
          plan.putTombstones.push({
            entityType: 'BONUS',
            syncId: lb.syncId,
            deletedAtMillis: rb.updatedAtMillis,
          });
          plan.summary.deleteLocalCount++;
        } else if (bonusCoreDiffers(lb, rb)) {
          plan.upsertBonuses.push({
            id: lb.id,
            scopeType: rb.scopeType,
            targetKey: rb.targetKey,
            title: rb.title,
            amountClp: rb.amountClp,
            isGross: rb.gross,
            note: rb.note,
            createdAtMillis: rb.createdAtMillis,
            syncId: rb.syncId,
            updatedAtMillis: rb.updatedAtMillis,
          });
          plan.summary.overwriteLocalCount++;
        }
      } else if (lb.updatedAtMillis > rb.updatedAtMillis && (rb.deleted || bonusCoreDiffers(lb, rb))) {
        plan.cloudUploads.push({ kind: 'BONUS', bonus: lb, deleted: false });
        plan.summary.uploadCount++;
      }
    }

    for (const [syncId, rb] of remote.remoteBonuses.entries()) {
      if (localBonusesBySync.has(syncId) || rb.deleted) continue;
      const tomb = tombMap.get(`BONUS:${syncId}`);
      if (tomb && tomb.deletedAtMillis >= rb.updatedAtMillis) {
        plan.cloudUploads.push({
          kind: 'BONUS',
          bonus: {
            id: 0,
            scopeType: rb.scopeType,
            targetKey: rb.targetKey,
            title: rb.title,
            amountClp: rb.amountClp,
            isGross: rb.gross,
            note: rb.note,
            createdAtMillis: rb.createdAtMillis,
            syncId,
            updatedAtMillis: tomb.deletedAtMillis,
          },
          deleted: true,
        });
        plan.summary.uploadCount++;
      } else {
        if (tomb) {
          plan.deleteTombstones.push({ entityType: 'BONUS', syncId });
        }
        plan.upsertBonuses.push({
          scopeType: rb.scopeType,
          targetKey: rb.targetKey,
          title: rb.title,
          amountClp: rb.amountClp,
          isGross: rb.gross,
          note: rb.note,
          createdAtMillis: rb.createdAtMillis,
          syncId,
          updatedAtMillis: rb.updatedAtMillis,
        });
        plan.summary.insertLocalCount++;
      }
    }

    // 4. Manual holidays
    const localHolidaysByDate = new Map(local.manualHolidays.map((h) => [h.dateIso, h]));
    for (const lh of local.manualHolidays) {
      const rh = remote.remoteHolidays.get(lh.dateIso);
      if (!rh) {
        plan.cloudUploads.push({ kind: 'MANUAL_HOLIDAY', holiday: lh, deleted: false });
        plan.summary.uploadCount++;
      } else if (rh.updatedAtMillis > lh.updatedAtMillis) {
        if (rh.deleted) {
          plan.deleteHolidayDates.push(lh.dateIso);
          plan.putTombstones.push({
            entityType: 'MANUAL_HOLIDAY',
            syncId: lh.dateIso,
            deletedAtMillis: rh.updatedAtMillis,
          });
          plan.summary.deleteLocalCount++;
        } else if (lh.isHoliday !== rh.holiday || lh.label !== rh.label) {
          plan.upsertHolidays.push({
            dateIso: rh.dateIso,
            isHoliday: rh.holiday,
            label: rh.label,
            updatedAtMillis: rh.updatedAtMillis,
          });
          plan.summary.overwriteLocalCount++;
        }
      } else if (
        lh.updatedAtMillis > rh.updatedAtMillis &&
        (rh.deleted || lh.isHoliday !== rh.holiday || lh.label !== rh.label)
      ) {
        plan.cloudUploads.push({ kind: 'MANUAL_HOLIDAY', holiday: lh, deleted: false });
        plan.summary.uploadCount++;
      }
    }

    for (const [dateIso, rh] of remote.remoteHolidays.entries()) {
      if (localHolidaysByDate.has(dateIso) || rh.deleted) continue;
      const tomb = tombMap.get(`MANUAL_HOLIDAY:${dateIso}`);
      if (tomb && tomb.deletedAtMillis >= rh.updatedAtMillis) {
        plan.cloudUploads.push({
          kind: 'MANUAL_HOLIDAY',
          holiday: {
            dateIso,
            isHoliday: false,
            label: rh.label,
            updatedAtMillis: tomb.deletedAtMillis,
          },
          deleted: true,
        });
        plan.summary.uploadCount++;
      } else {
        if (tomb) {
          plan.deleteTombstones.push({ entityType: 'MANUAL_HOLIDAY', syncId: dateIso });
        }
        plan.upsertHolidays.push({
          dateIso,
          isHoliday: rh.holiday,
          label: rh.label,
          updatedAtMillis: rh.updatedAtMillis,
        });
        plan.summary.insertLocalCount++;
      }
    }

    // 5. Tariff config
    if (!remote.remoteTariff) {
      plan.cloudUploads.push({ kind: 'TARIFF', tariff: local.tariffConfig });
      plan.summary.uploadCount++;
    } else if (tariffDiffers(local.tariffConfig, remote.remoteTariff)) {
      if (remote.remoteTariff.updatedAtMillis > local.tariffConfig.updatedAtMillis) {
        plan.newTariffConfig = {
          weekdayBaseClp: remote.remoteTariff.weekdayBaseClp,
          weekendHolidayBaseClp: remote.remoteTariff.weekendHolidayBaseClp,
          skuValueClp: remote.remoteTariff.skuValueClp,
          minSkuCount: Math.max(1, remote.remoteTariff.minSkuCount),
          retentionPercent: remote.remoteTariff.retentionPercent,
          paymentPeriodType: remote.remoteTariff.paymentPeriodType,
          wizardCompleted: remote.remoteTariff.wizardCompleted,
          preferGrossProminent: remote.remoteTariff.preferGrossProminent,
          lastBackupMillis: local.tariffConfig.lastBackupMillis,
          updatedAtMillis: remote.remoteTariff.updatedAtMillis,
        };
        plan.summary.tariffWillOverwriteLocal = true;
      } else {
        plan.cloudUploads.push({ kind: 'TARIFF', tariff: local.tariffConfig });
        plan.summary.uploadCount++;
      }
    }

    // 6. Wallet movements
    const localWalletBySync = new Map(local.walletMovements.map((w) => [w.syncId, w]));
    for (const lw of local.walletMovements) {
      const rw = remote.remoteWalletMovements.get(lw.syncId);
      if (!rw) {
        plan.cloudUploads.push({ kind: 'WALLET_MOVEMENT', movement: lw, deleted: false });
        plan.summary.uploadCount++;
      } else if (rw.updatedAtMillis > lw.updatedAtMillis) {
        if (rw.deleted) {
          plan.deleteWalletMovementIds.push(lw.id);
          plan.putTombstones.push({
            entityType: 'WALLET_MOVEMENT',
            syncId: lw.syncId,
            deletedAtMillis: rw.updatedAtMillis,
          });
          plan.summary.deleteLocalCount++;
        } else if (walletMovementCoreDiffers(lw, rw)) {
          plan.upsertWalletMovements.push({
            id: lw.id,
            syncId: rw.syncId,
            type: rw.type,
            amountClp: rw.amountClp,
            timestampMillis: rw.timestampMillis,
            linkedPaymentSyncId: rw.linkedPaymentSyncId,
            discountClp: rw.discountClp,
            netAmountClp: rw.netAmountClp,
            withdrawalStatus: rw.withdrawalStatus,
            receivedAmountClp: rw.receivedAmountClp,
            receivedDifferenceClp: rw.receivedDifferenceClp,
            receivedAtMillis: rw.receivedAtMillis,
            deliveryDurationMillis: rw.deliveryDurationMillis,
            updatedAtMillis: rw.updatedAtMillis,
          });
          plan.summary.overwriteLocalCount++;
        }
      } else if (
        lw.updatedAtMillis > rw.updatedAtMillis &&
        (rw.deleted || walletMovementCoreDiffers(lw, rw))
      ) {
        plan.cloudUploads.push({ kind: 'WALLET_MOVEMENT', movement: lw, deleted: false });
        plan.summary.uploadCount++;
      }
    }

    for (const [syncId, rw] of remote.remoteWalletMovements.entries()) {
      if (localWalletBySync.has(syncId) || rw.deleted) continue;
      const tomb = tombMap.get(`WALLET_MOVEMENT:${syncId}`);
      if (tomb && tomb.deletedAtMillis >= rw.updatedAtMillis) {
        plan.cloudUploads.push({
          kind: 'WALLET_MOVEMENT',
          movement: {
            id: 0,
            syncId,
            type: rw.type,
            amountClp: rw.amountClp,
            timestampMillis: rw.timestampMillis,
            linkedPaymentSyncId: rw.linkedPaymentSyncId,
            discountClp: rw.discountClp,
            netAmountClp: rw.netAmountClp,
            withdrawalStatus: rw.withdrawalStatus,
            receivedAmountClp: rw.receivedAmountClp,
            receivedDifferenceClp: rw.receivedDifferenceClp,
            receivedAtMillis: rw.receivedAtMillis,
            deliveryDurationMillis: rw.deliveryDurationMillis,
            updatedAtMillis: tomb.deletedAtMillis,
          },
          deleted: true,
        });
        plan.summary.uploadCount++;
      } else {
        if (tomb) {
          plan.deleteTombstones.push({ entityType: 'WALLET_MOVEMENT', syncId });
        }
        plan.upsertWalletMovements.push({
          syncId,
          type: rw.type,
          amountClp: rw.amountClp,
          timestampMillis: rw.timestampMillis,
          linkedPaymentSyncId: rw.linkedPaymentSyncId,
          discountClp: rw.discountClp,
          netAmountClp: rw.netAmountClp,
          withdrawalStatus: rw.withdrawalStatus,
          receivedAmountClp: rw.receivedAmountClp,
          receivedDifferenceClp: rw.receivedDifferenceClp,
          receivedAtMillis: rw.receivedAtMillis,
          deliveryDurationMillis: rw.deliveryDurationMillis,
          updatedAtMillis: rw.updatedAtMillis,
        });
        plan.summary.insertLocalCount++;
      }
    }

    // 7. Received payments
    const localPaymentsBySync = new Map(local.receivedPayments.map((p) => [p.syncId, p]));
    for (const lp of local.receivedPayments) {
      const rp = remote.remoteReceivedPayments.get(lp.syncId);
      if (!rp) {
        plan.cloudUploads.push({ kind: 'RECEIVED_PAYMENT', payment: lp, deleted: false });
        plan.summary.uploadCount++;
      } else if (rp.updatedAtMillis > lp.updatedAtMillis) {
        if (rp.deleted) {
          plan.deleteReceivedPaymentIds.push(lp.id);
          plan.putTombstones.push({
            entityType: 'RECEIVED_PAYMENT',
            syncId: lp.syncId,
            deletedAtMillis: rp.updatedAtMillis,
          });
          plan.summary.deleteLocalCount++;
        } else if (receivedPaymentCoreDiffers(lp, rp)) {
          plan.upsertReceivedPayments.push({
            id: lp.id,
            syncId: rp.syncId,
            amountClp: rp.amountClp,
            timestampMillis: rp.timestampMillis,
            dateIso: rp.dateIso,
            note: rp.note,
            updatedAtMillis: rp.updatedAtMillis,
          });
          plan.summary.overwriteLocalCount++;
        }
      } else if (
        lp.updatedAtMillis > rp.updatedAtMillis &&
        (rp.deleted || receivedPaymentCoreDiffers(lp, rp))
      ) {
        plan.cloudUploads.push({ kind: 'RECEIVED_PAYMENT', payment: lp, deleted: false });
        plan.summary.uploadCount++;
      }
    }

    for (const [syncId, rp] of remote.remoteReceivedPayments.entries()) {
      if (localPaymentsBySync.has(syncId) || rp.deleted) continue;
      const tomb = tombMap.get(`RECEIVED_PAYMENT:${syncId}`);
      if (tomb && tomb.deletedAtMillis >= rp.updatedAtMillis) {
        plan.cloudUploads.push({
          kind: 'RECEIVED_PAYMENT',
          payment: {
            id: 0,
            syncId,
            amountClp: rp.amountClp,
            timestampMillis: rp.timestampMillis,
            dateIso: rp.dateIso,
            note: rp.note,
            updatedAtMillis: tomb.deletedAtMillis,
          },
          deleted: true,
        });
        plan.summary.uploadCount++;
      } else {
        if (tomb) {
          plan.deleteTombstones.push({ entityType: 'RECEIVED_PAYMENT', syncId });
        }
        plan.upsertReceivedPayments.push({
          syncId,
          amountClp: rp.amountClp,
          timestampMillis: rp.timestampMillis,
          dateIso: rp.dateIso,
          note: rp.note,
          updatedAtMillis: rp.updatedAtMillis,
        });
        plan.summary.insertLocalCount++;
      }
    }

    return plan;
  }

  private async executeMergePlan(uid: string, plan: SyncMergePlan): Promise<void> {
    this.onStatusChanged({
      phase: 'SYNCING',
      statusDetail: 'Sincronizando cambios...',
      pendingConflict: null,
    });

    await this.withMutex(async () => {
      await dbApplyCloudSyncMutations({
        upsertOrders: plan.upsertOrders,
        deleteOrderIds: plan.deleteOrderIds,
        upsertNotes: plan.upsertNotes,
        deleteNoteDates: plan.deleteNoteDates,
        upsertBonuses: plan.upsertBonuses,
        deleteBonusIds: plan.deleteBonusIds,
        upsertHolidays: plan.upsertHolidays,
        deleteHolidayDates: plan.deleteHolidayDates,
        upsertWalletMovements: plan.upsertWalletMovements,
        deleteWalletMovementIds: plan.deleteWalletMovementIds,
        upsertReceivedPayments: plan.upsertReceivedPayments,
        deleteReceivedPaymentIds: plan.deleteReceivedPaymentIds,
        putTombstones: plan.putTombstones,
        deleteTombstones: plan.deleteTombstones,
      });

      if (plan.newTariffConfig) {
        saveTariffConfig(plan.newTariffConfig);
      }
    });

    // Batched writes up to 400 operations per WriteBatch
    const uploads = plan.cloudUploads;
    for (let i = 0; i < uploads.length; i += 400) {
      const chunk = uploads.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const item of chunk) {
        if (item.kind === 'ORDER') {
          const ref = doc(db, `users/${uid}/orders/${item.order.syncId}`);
          if (this.knownRemoteOrders.has(item.order.syncId)) {
            batch.update(ref, toOrderUpdatePayload(item.order, item.deleted));
          } else {
            batch.set(ref, toOrderCreatePayload(item.order, item.deleted));
            this.knownRemoteOrders.add(item.order.syncId);
          }
        } else if (item.kind === 'DAILY_NOTE') {
          const ref = doc(db, `users/${uid}/daily_notes/${item.note.dateIso}`);
          batch.set(ref, toDailyNotePayload(item.note, item.deleted));
          this.knownRemoteNotes.add(item.note.dateIso);
        } else if (item.kind === 'BONUS') {
          const ref = doc(db, `users/${uid}/bonuses/${item.bonus.syncId}`);
          if (this.knownRemoteBonuses.has(item.bonus.syncId)) {
            batch.update(ref, toBonusUpdatePayload(item.bonus, item.deleted));
          } else {
            batch.set(ref, toBonusCreatePayload(item.bonus, item.deleted));
            this.knownRemoteBonuses.add(item.bonus.syncId);
          }
        } else if (item.kind === 'MANUAL_HOLIDAY') {
          const ref = doc(db, `users/${uid}/manual_holidays/${item.holiday.dateIso}`);
          batch.set(ref, toManualHolidayPayload(item.holiday, item.deleted));
          this.knownRemoteHolidays.add(item.holiday.dateIso);
        } else if (item.kind === 'WALLET_MOVEMENT') {
          const ref = doc(db, `users/${uid}/wallet_movements/${item.movement.syncId}`);
          if (this.knownRemoteWalletMovements.has(item.movement.syncId)) {
            batch.update(ref, toWalletMovementUpdatePayload(item.movement, item.deleted));
          } else {
            batch.set(ref, toWalletMovementCreatePayload(item.movement, item.deleted));
            this.knownRemoteWalletMovements.add(item.movement.syncId);
          }
        } else if (item.kind === 'RECEIVED_PAYMENT') {
          const ref = doc(db, `users/${uid}/received_payments/${item.payment.syncId}`);
          if (this.knownRemoteReceivedPayments.has(item.payment.syncId)) {
            batch.update(ref, toReceivedPaymentUpdatePayload(item.payment, item.deleted));
          } else {
            batch.set(ref, toReceivedPaymentCreatePayload(item.payment, item.deleted));
            this.knownRemoteReceivedPayments.add(item.payment.syncId);
          }
        } else if (item.kind === 'TARIFF') {
          const ref = doc(db, `users/${uid}/settings/tariff_config`);
          batch.set(ref, toTariffPayload(item.tariff));
          this.knownRemoteTariff = true;
        }
      }

      try {
        await batch.commit();
      } catch (e) {
        handleFirestoreError(e, OperationType.WRITE, `users/${uid}`);
      }
    }

    const now = Date.now();
    saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
    await this.onDataChanged();

    this.startRealtimeListeners(uid);
    this.onStatusChanged({
      phase: 'SYNCED',
      statusDetail: 'Sincronización en tiempo real activa',
      lastCloudSyncMillis: now,
      errorMessage: null,
      pendingConflict: null,
    });
  }

  private async checkDocExistsSafely(ref: ReturnType<typeof doc>): Promise<boolean> {
    try {
      const snap = await getDoc(ref);
      return snap.exists();
    } catch {
      return false;
    }
  }

  private startRealtimeListeners(uid: string): void {
    // 1. Orders listener
    this.unsubs.push(
      onSnapshot(
        collection(db, `users/${uid}/orders`),
        (snap) => {
          void this.withMutex(async () => {
            const local = await loadAllLocalData();
            const localBySync = new Map(local.orders.map((o) => [o.syncId, o]));
            const tombMap = new Map(
              local.tombstones
                .filter((t) => t.entityType === 'ORDER')
                .map((t) => [t.syncId, t])
            );

            const upsertOrders: Array<Omit<OrderEntity, 'id'> & { id?: number }> = [];
            const deleteOrderIds: number[] = [];
            const putTombstones: SyncTombstoneEntity[] = [];
            const deleteTombstones: Array<{ entityType: TombstoneEntityType; syncId: string }> = [];

            for (const d of snap.docs) {
              this.knownRemoteOrders.add(d.id);
              const data = d.data();
              const ro: RemoteOrderDoc = {
                syncId: d.id,
                dateIso: String(data.dateIso ?? ''),
                timestampMillis: Number(data.timestampMillis ?? 0),
                orderCode: String(data.orderCode ?? ''),
                skuCount: Number(data.skuCount ?? 1),
                note: String(data.note ?? ''),
                shift: data.shift === 'AM' || data.shift === 'PM' || data.shift === 'FULL' ? data.shift : null,
                appliedBaseClp: Number(data.appliedBaseClp ?? 0),
                appliedSkuValueClp: Number(data.appliedSkuValueClp ?? 0),
                appliedMinSku: Number(data.appliedMinSku ?? 1),
                appliedRetentionPercent: Number(data.appliedRetentionPercent ?? 15.25),
                holidayOrWeekend: Boolean(data.holidayOrWeekend),
                grossClp: Number(data.grossClp ?? 0),
                estimatedRetentionClp: Number(data.estimatedRetentionClp ?? 0),
                estimatedNetClp: Number(data.estimatedNetClp ?? 0),
                updatedAtMillis: Number(data.updatedAtMillis ?? 0),
                deleted: Boolean(data.deleted),
              };

              const lo = localBySync.get(d.id);
              if (lo) {
                if (ro.updatedAtMillis > lo.updatedAtMillis) {
                  if (ro.deleted) {
                    deleteOrderIds.push(lo.id);
                    putTombstones.push({
                      entityType: 'ORDER',
                      syncId: d.id,
                      deletedAtMillis: ro.updatedAtMillis,
                    });
                  } else if (orderCoreDiffers(lo, ro)) {
                    upsertOrders.push({
                      id: lo.id,
                      dateIso: ro.dateIso,
                      timestampMillis: ro.timestampMillis,
                      orderCode: ro.orderCode,
                      skuCount: ro.skuCount,
                      note: ro.note,
                      shift: ro.shift,
                      appliedBaseClp: ro.appliedBaseClp,
                      appliedSkuValueClp: ro.appliedSkuValueClp,
                      appliedMinSku: ro.appliedMinSku,
                      appliedRetentionPercent: ro.appliedRetentionPercent,
                      isHolidayOrWeekend: ro.holidayOrWeekend,
                      grossClp: ro.grossClp,
                      estimatedRetentionClp: ro.estimatedRetentionClp,
                      estimatedNetClp: ro.estimatedNetClp,
                      syncId: ro.syncId,
                      updatedAtMillis: ro.updatedAtMillis,
                    });
                  }
                }
              } else if (!ro.deleted) {
                const tomb = tombMap.get(d.id);
                if (!tomb || ro.updatedAtMillis > tomb.deletedAtMillis) {
                  if (tomb) {
                    deleteTombstones.push({ entityType: 'ORDER', syncId: d.id });
                  }
                  upsertOrders.push({
                    dateIso: ro.dateIso,
                    timestampMillis: ro.timestampMillis,
                    orderCode: ro.orderCode,
                    skuCount: ro.skuCount,
                    note: ro.note,
                    shift: ro.shift,
                    appliedBaseClp: ro.appliedBaseClp,
                    appliedSkuValueClp: ro.appliedSkuValueClp,
                    appliedMinSku: ro.appliedMinSku,
                    appliedRetentionPercent: ro.appliedRetentionPercent,
                    isHolidayOrWeekend: ro.holidayOrWeekend,
                    grossClp: ro.grossClp,
                    estimatedRetentionClp: ro.estimatedRetentionClp,
                    estimatedNetClp: ro.estimatedNetClp,
                    syncId: ro.syncId,
                    updatedAtMillis: ro.updatedAtMillis,
                  });
                }
              }
            }

            if (
              upsertOrders.length > 0 ||
              deleteOrderIds.length > 0 ||
              putTombstones.length > 0 ||
              deleteTombstones.length > 0
            ) {
              await dbApplyCloudSyncMutations({
                upsertOrders,
                deleteOrderIds,
                upsertNotes: [],
                deleteNoteDates: [],
                upsertBonuses: [],
                deleteBonusIds: [],
                upsertHolidays: [],
                deleteHolidayDates: [],
                putTombstones,
                deleteTombstones,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}/orders`)
      )
    );

    // 2. Daily notes listener
    this.unsubs.push(
      onSnapshot(
        collection(db, `users/${uid}/daily_notes`),
        (snap) => {
          void this.withMutex(async () => {
            const local = await loadAllLocalData();
            const localByDate = new Map(local.dailyNotes.map((n) => [n.dateIso, n]));
            const tombMap = new Map(
              local.tombstones
                .filter((t) => t.entityType === 'DAILY_NOTE')
                .map((t) => [t.syncId, t])
            );

            const upsertNotes: DailyNoteEntity[] = [];
            const deleteNoteDates: string[] = [];
            const putTombstones: SyncTombstoneEntity[] = [];
            const deleteTombstones: Array<{ entityType: TombstoneEntityType; syncId: string }> = [];

            for (const d of snap.docs) {
              this.knownRemoteNotes.add(d.id);
              const data = d.data();
              const rn: RemoteDailyNoteDoc = {
                dateIso: d.id,
                note: String(data.note ?? ''),
                updatedAtMillis: Number(data.updatedAtMillis ?? 0),
                deleted: Boolean(data.deleted),
              };
              const ln = localByDate.get(d.id);
              if (ln) {
                if (rn.updatedAtMillis > ln.updatedAtMillis) {
                  if (rn.deleted) {
                    deleteNoteDates.push(d.id);
                    putTombstones.push({
                      entityType: 'DAILY_NOTE',
                      syncId: d.id,
                      deletedAtMillis: rn.updatedAtMillis,
                    });
                  } else if (ln.note !== rn.note) {
                    upsertNotes.push({
                      dateIso: rn.dateIso,
                      note: rn.note,
                      updatedAtMillis: rn.updatedAtMillis,
                    });
                  }
                }
              } else if (!rn.deleted) {
                const tomb = tombMap.get(d.id);
                if (!tomb || rn.updatedAtMillis > tomb.deletedAtMillis) {
                  if (tomb) {
                    deleteTombstones.push({ entityType: 'DAILY_NOTE', syncId: d.id });
                  }
                  upsertNotes.push({
                    dateIso: rn.dateIso,
                    note: rn.note,
                    updatedAtMillis: rn.updatedAtMillis,
                  });
                }
              }
            }

            if (
              upsertNotes.length > 0 ||
              deleteNoteDates.length > 0 ||
              putTombstones.length > 0 ||
              deleteTombstones.length > 0
            ) {
              await dbApplyCloudSyncMutations({
                upsertOrders: [],
                deleteOrderIds: [],
                upsertNotes,
                deleteNoteDates,
                upsertBonuses: [],
                deleteBonusIds: [],
                upsertHolidays: [],
                deleteHolidayDates: [],
                putTombstones,
                deleteTombstones,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}/daily_notes`)
      )
    );

    // 3. Bonuses listener
    this.unsubs.push(
      onSnapshot(
        collection(db, `users/${uid}/bonuses`),
        (snap) => {
          void this.withMutex(async () => {
            const local = await loadAllLocalData();
            const localBySync = new Map(local.bonuses.map((b) => [b.syncId, b]));
            const tombMap = new Map(
              local.tombstones
                .filter((t) => t.entityType === 'BONUS')
                .map((t) => [t.syncId, t])
            );

            const upsertBonuses: Array<Omit<BonusEntity, 'id'> & { id?: number }> = [];
            const deleteBonusIds: number[] = [];
            const putTombstones: SyncTombstoneEntity[] = [];
            const deleteTombstones: Array<{ entityType: TombstoneEntityType; syncId: string }> = [];

            for (const d of snap.docs) {
              this.knownRemoteBonuses.add(d.id);
              const data = d.data();
              const rb: RemoteBonusDoc = {
                syncId: d.id,
                scopeType: data.scopeType === 'WEEK' ? 'WEEK' : 'DAY',
                targetKey: String(data.targetKey ?? ''),
                title: String(data.title ?? ''),
                amountClp: Number(data.amountClp ?? 0),
                gross: Boolean(data.gross),
                note: String(data.note ?? ''),
                createdAtMillis: Number(data.createdAtMillis ?? 0),
                updatedAtMillis: Number(data.updatedAtMillis ?? 0),
                deleted: Boolean(data.deleted),
              };
              const lb = localBySync.get(d.id);
              if (lb) {
                if (rb.updatedAtMillis > lb.updatedAtMillis) {
                  if (rb.deleted) {
                    deleteBonusIds.push(lb.id);
                    putTombstones.push({
                      entityType: 'BONUS',
                      syncId: d.id,
                      deletedAtMillis: rb.updatedAtMillis,
                    });
                  } else if (bonusCoreDiffers(lb, rb)) {
                    upsertBonuses.push({
                      id: lb.id,
                      scopeType: rb.scopeType,
                      targetKey: rb.targetKey,
                      title: rb.title,
                      amountClp: rb.amountClp,
                      isGross: rb.gross,
                      note: rb.note,
                      createdAtMillis: rb.createdAtMillis,
                      syncId: rb.syncId,
                      updatedAtMillis: rb.updatedAtMillis,
                    });
                  }
                }
              } else if (!rb.deleted) {
                const tomb = tombMap.get(d.id);
                if (!tomb || rb.updatedAtMillis > tomb.deletedAtMillis) {
                  if (tomb) {
                    deleteTombstones.push({ entityType: 'BONUS', syncId: d.id });
                  }
                  upsertBonuses.push({
                    scopeType: rb.scopeType,
                    targetKey: rb.targetKey,
                    title: rb.title,
                    amountClp: rb.amountClp,
                    isGross: rb.gross,
                    note: rb.note,
                    createdAtMillis: rb.createdAtMillis,
                    syncId: rb.syncId,
                    updatedAtMillis: rb.updatedAtMillis,
                  });
                }
              }
            }

            if (
              upsertBonuses.length > 0 ||
              deleteBonusIds.length > 0 ||
              putTombstones.length > 0 ||
              deleteTombstones.length > 0
            ) {
              await dbApplyCloudSyncMutations({
                upsertOrders: [],
                deleteOrderIds: [],
                upsertNotes: [],
                deleteNoteDates: [],
                upsertBonuses,
                deleteBonusIds,
                upsertHolidays: [],
                deleteHolidayDates: [],
                putTombstones,
                deleteTombstones,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}/bonuses`)
      )
    );

    // 4. Manual holidays listener
    this.unsubs.push(
      onSnapshot(
        collection(db, `users/${uid}/manual_holidays`),
        (snap) => {
          void this.withMutex(async () => {
            const local = await loadAllLocalData();
            const localByDate = new Map(local.manualHolidays.map((h) => [h.dateIso, h]));
            const tombMap = new Map(
              local.tombstones
                .filter((t) => t.entityType === 'MANUAL_HOLIDAY')
                .map((t) => [t.syncId, t])
            );

            const upsertHolidays: ManualHolidayEntity[] = [];
            const deleteHolidayDates: string[] = [];
            const putTombstones: SyncTombstoneEntity[] = [];
            const deleteTombstones: Array<{ entityType: TombstoneEntityType; syncId: string }> = [];

            for (const d of snap.docs) {
              this.knownRemoteHolidays.add(d.id);
              const data = d.data();
              const rh: RemoteManualHolidayDoc = {
                dateIso: d.id,
                holiday: Boolean(data.holiday),
                label: String(data.label ?? 'Feriado especial'),
                updatedAtMillis: Number(data.updatedAtMillis ?? 0),
                deleted: Boolean(data.deleted),
              };
              const lh = localByDate.get(d.id);
              if (lh) {
                if (rh.updatedAtMillis > lh.updatedAtMillis) {
                  if (rh.deleted) {
                    deleteHolidayDates.push(d.id);
                    putTombstones.push({
                      entityType: 'MANUAL_HOLIDAY',
                      syncId: d.id,
                      deletedAtMillis: rh.updatedAtMillis,
                    });
                  } else if (lh.isHoliday !== rh.holiday || lh.label !== rh.label) {
                    upsertHolidays.push({
                      dateIso: rh.dateIso,
                      isHoliday: rh.holiday,
                      label: rh.label,
                      updatedAtMillis: rh.updatedAtMillis,
                    });
                  }
                }
              } else if (!rh.deleted) {
                const tomb = tombMap.get(d.id);
                if (!tomb || rh.updatedAtMillis > tomb.deletedAtMillis) {
                  if (tomb) {
                    deleteTombstones.push({ entityType: 'MANUAL_HOLIDAY', syncId: d.id });
                  }
                  upsertHolidays.push({
                    dateIso: rh.dateIso,
                    isHoliday: rh.holiday,
                    label: rh.label,
                    updatedAtMillis: rh.updatedAtMillis,
                  });
                }
              }
            }

            if (
              upsertHolidays.length > 0 ||
              deleteHolidayDates.length > 0 ||
              putTombstones.length > 0 ||
              deleteTombstones.length > 0
            ) {
              await dbApplyCloudSyncMutations({
                upsertOrders: [],
                deleteOrderIds: [],
                upsertNotes: [],
                deleteNoteDates: [],
                upsertBonuses: [],
                deleteBonusIds: [],
                upsertHolidays,
                deleteHolidayDates,
                putTombstones,
                deleteTombstones,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}/manual_holidays`)
      )
    );

    // 5. Tariff config listener
    this.unsubs.push(
      onSnapshot(
        doc(db, `users/${uid}/settings/tariff_config`),
        (snap) => {
          if (!snap.exists()) return;
          this.knownRemoteTariff = true;
          void this.withMutex(async () => {
            const data = snap.data();
            const rt: RemoteTariffDoc = {
              weekdayBaseClp: Number(data.weekdayBaseClp ?? 1500),
              weekendHolidayBaseClp: Number(data.weekendHolidayBaseClp ?? 2000),
              skuValueClp: Number(data.skuValueClp ?? 100),
              minSkuCount: Math.max(1, Number(data.minSkuCount ?? 1)),
              retentionPercent: Number(data.retentionPercent ?? 15.25),
              paymentPeriodType:
                data.paymentPeriodType === 'BIWEEKLY_1_15_16_END' ||
                data.paymentPeriodType === 'MONTHLY_1'
                  ? data.paymentPeriodType
                  : 'WEEKLY_MONDAY',
              wizardCompleted: Boolean(data.wizardCompleted),
              preferGrossProminent: Boolean(data.preferGrossProminent),
              updatedAtMillis: Number(data.updatedAtMillis ?? 0),
            };
            const local = await loadAllLocalData();
            if (
              rt.updatedAtMillis > local.tariffConfig.updatedAtMillis &&
              tariffDiffers(local.tariffConfig, rt)
            ) {
              saveTariffConfig({
                weekdayBaseClp: rt.weekdayBaseClp,
                weekendHolidayBaseClp: rt.weekendHolidayBaseClp,
                skuValueClp: rt.skuValueClp,
                minSkuCount: rt.minSkuCount,
                retentionPercent: rt.retentionPercent,
                paymentPeriodType: rt.paymentPeriodType,
                wizardCompleted: rt.wizardCompleted,
                preferGrossProminent: rt.preferGrossProminent,
                lastBackupMillis: local.tariffConfig.lastBackupMillis,
                updatedAtMillis: rt.updatedAtMillis,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}/settings/tariff_config`)
      )
    );

    // 6. Wallet movements listener
    this.unsubs.push(
      onSnapshot(
        collection(db, `users/${uid}/wallet_movements`),
        (snap) => {
          void this.withMutex(async () => {
            const local = await loadAllLocalData();
            const localBySync = new Map(local.walletMovements.map((w) => [w.syncId, w]));
            const tombMap = new Map(
              local.tombstones
                .filter((t) => t.entityType === 'WALLET_MOVEMENT')
                .map((t) => [t.syncId, t])
            );

            const upsertWalletMovements: Array<
              Omit<WalletMovementEntity, 'id'> & { id?: number }
            > = [];
            const deleteWalletMovementIds: number[] = [];
            const putTombstones: SyncTombstoneEntity[] = [];
            const deleteTombstones: Array<{
              entityType: TombstoneEntityType;
              syncId: string;
            }> = [];

            for (const d of snap.docs) {
              this.knownRemoteWalletMovements.add(d.id);
              const rw = parseRemoteWalletMovement(d.id, d.data());
              const lw = localBySync.get(d.id);
              if (lw) {
                if (rw.updatedAtMillis > lw.updatedAtMillis) {
                  if (rw.deleted) {
                    deleteWalletMovementIds.push(lw.id);
                    putTombstones.push({
                      entityType: 'WALLET_MOVEMENT',
                      syncId: d.id,
                      deletedAtMillis: rw.updatedAtMillis,
                    });
                  } else if (walletMovementCoreDiffers(lw, rw)) {
                    upsertWalletMovements.push({
                      id: lw.id,
                      syncId: rw.syncId,
                      type: rw.type,
                      amountClp: rw.amountClp,
                      timestampMillis: rw.timestampMillis,
                      linkedPaymentSyncId: rw.linkedPaymentSyncId,
                      discountClp: rw.discountClp,
                      netAmountClp: rw.netAmountClp,
                      withdrawalStatus: rw.withdrawalStatus,
                      receivedAmountClp: rw.receivedAmountClp,
                      receivedDifferenceClp: rw.receivedDifferenceClp,
                      receivedAtMillis: rw.receivedAtMillis,
                      deliveryDurationMillis: rw.deliveryDurationMillis,
                      updatedAtMillis: rw.updatedAtMillis,
                    });
                  }
                }
              } else if (!rw.deleted) {
                const tomb = tombMap.get(d.id);
                if (!tomb || rw.updatedAtMillis > tomb.deletedAtMillis) {
                  if (tomb) {
                    deleteTombstones.push({ entityType: 'WALLET_MOVEMENT', syncId: d.id });
                  }
                  upsertWalletMovements.push({
                    syncId: rw.syncId,
                    type: rw.type,
                    amountClp: rw.amountClp,
                    timestampMillis: rw.timestampMillis,
                    linkedPaymentSyncId: rw.linkedPaymentSyncId,
                    discountClp: rw.discountClp,
                    netAmountClp: rw.netAmountClp,
                    withdrawalStatus: rw.withdrawalStatus,
                    receivedAmountClp: rw.receivedAmountClp,
                    receivedDifferenceClp: rw.receivedDifferenceClp,
                    receivedAtMillis: rw.receivedAtMillis,
                    deliveryDurationMillis: rw.deliveryDurationMillis,
                    updatedAtMillis: rw.updatedAtMillis,
                  });
                }
              }
            }

            if (
              upsertWalletMovements.length > 0 ||
              deleteWalletMovementIds.length > 0 ||
              putTombstones.length > 0 ||
              deleteTombstones.length > 0
            ) {
              await dbApplyCloudSyncMutations({
                upsertOrders: [],
                deleteOrderIds: [],
                upsertNotes: [],
                deleteNoteDates: [],
                upsertBonuses: [],
                deleteBonusIds: [],
                upsertHolidays: [],
                deleteHolidayDates: [],
                upsertWalletMovements,
                deleteWalletMovementIds,
                putTombstones,
                deleteTombstones,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) => handleFirestoreError(error, OperationType.GET, `users/${uid}/wallet_movements`)
      )
    );

    // 7. Received payments listener
    this.unsubs.push(
      onSnapshot(
        collection(db, `users/${uid}/received_payments`),
        (snap) => {
          void this.withMutex(async () => {
            const local = await loadAllLocalData();
            const localBySync = new Map(local.receivedPayments.map((p) => [p.syncId, p]));
            const tombMap = new Map(
              local.tombstones
                .filter((t) => t.entityType === 'RECEIVED_PAYMENT')
                .map((t) => [t.syncId, t])
            );

            const upsertReceivedPayments: Array<
              Omit<ReceivedPaymentEntity, 'id'> & { id?: number }
            > = [];
            const deleteReceivedPaymentIds: number[] = [];
            const putTombstones: SyncTombstoneEntity[] = [];
            const deleteTombstones: Array<{
              entityType: TombstoneEntityType;
              syncId: string;
            }> = [];

            for (const d of snap.docs) {
              this.knownRemoteReceivedPayments.add(d.id);
              const rp = parseRemoteReceivedPayment(d.id, d.data());
              const lp = localBySync.get(d.id);
              if (lp) {
                if (rp.updatedAtMillis > lp.updatedAtMillis) {
                  if (rp.deleted) {
                    deleteReceivedPaymentIds.push(lp.id);
                    putTombstones.push({
                      entityType: 'RECEIVED_PAYMENT',
                      syncId: d.id,
                      deletedAtMillis: rp.updatedAtMillis,
                    });
                  } else if (receivedPaymentCoreDiffers(lp, rp)) {
                    upsertReceivedPayments.push({
                      id: lp.id,
                      syncId: rp.syncId,
                      amountClp: rp.amountClp,
                      timestampMillis: rp.timestampMillis,
                      dateIso: rp.dateIso,
                      note: rp.note,
                      updatedAtMillis: rp.updatedAtMillis,
                    });
                  }
                }
              } else if (!rp.deleted) {
                const tomb = tombMap.get(d.id);
                if (!tomb || rp.updatedAtMillis > tomb.deletedAtMillis) {
                  if (tomb) {
                    deleteTombstones.push({ entityType: 'RECEIVED_PAYMENT', syncId: d.id });
                  }
                  upsertReceivedPayments.push({
                    syncId: rp.syncId,
                    amountClp: rp.amountClp,
                    timestampMillis: rp.timestampMillis,
                    dateIso: rp.dateIso,
                    note: rp.note,
                    updatedAtMillis: rp.updatedAtMillis,
                  });
                }
              }
            }

            if (
              upsertReceivedPayments.length > 0 ||
              deleteReceivedPaymentIds.length > 0 ||
              putTombstones.length > 0 ||
              deleteTombstones.length > 0
            ) {
              await dbApplyCloudSyncMutations({
                upsertOrders: [],
                deleteOrderIds: [],
                upsertNotes: [],
                deleteNoteDates: [],
                upsertBonuses: [],
                deleteBonusIds: [],
                upsertHolidays: [],
                deleteHolidayDates: [],
                upsertReceivedPayments,
                deleteReceivedPaymentIds,
                putTombstones,
                deleteTombstones,
              });
              await this.onDataChanged();
            }
          });
        },
        (error) =>
          handleFirestoreError(error, OperationType.GET, `users/${uid}/received_payments`)
      )
    );
  }

  async pushOrder(uid: string, order: OrderEntity, deleted: boolean): Promise<void> {
    const path = `users/${uid}/orders/${order.syncId}`;
    const ref = doc(db, path);
    try {
      if (!this.knownRemoteOrders.has(order.syncId) && (await this.checkDocExistsSafely(ref))) {
        this.knownRemoteOrders.add(order.syncId);
      }

      if (this.knownRemoteOrders.has(order.syncId)) {
        const updatePayload = deleted
          ? {
              deleted: true,
              updatedAtMillis: Math.max(0, Math.round(order.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            }
          : toOrderUpdatePayload(order, false);
        try {
          await updateDoc(ref, updatePayload);
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toOrderCreatePayload(order, deleted));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toOrderCreatePayload(order, deleted));
        this.knownRemoteOrders.add(order.syncId);
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushDailyNote(uid: string, note: DailyNoteEntity, deleted: boolean): Promise<void> {
    const path = `users/${uid}/daily_notes/${note.dateIso}`;
    const ref = doc(db, path);
    try {
      if (!this.knownRemoteNotes.has(note.dateIso) && (await this.checkDocExistsSafely(ref))) {
        this.knownRemoteNotes.add(note.dateIso);
      }

      if (this.knownRemoteNotes.has(note.dateIso)) {
        const updatePayload = deleted
          ? {
              deleted: true,
              updatedAtMillis: Math.max(0, Math.round(note.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            }
          : {
              note: note.note.slice(0, 2000),
              deleted: false,
              updatedAtMillis: Math.max(0, Math.round(note.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            };
        try {
          await updateDoc(ref, updatePayload);
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toDailyNotePayload(note, deleted));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toDailyNotePayload(note, deleted));
        this.knownRemoteNotes.add(note.dateIso);
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushBonus(uid: string, bonus: BonusEntity, deleted: boolean): Promise<void> {
    const path = `users/${uid}/bonuses/${bonus.syncId}`;
    const ref = doc(db, path);
    try {
      if (!this.knownRemoteBonuses.has(bonus.syncId) && (await this.checkDocExistsSafely(ref))) {
        this.knownRemoteBonuses.add(bonus.syncId);
      }

      if (this.knownRemoteBonuses.has(bonus.syncId)) {
        const updatePayload = deleted
          ? {
              deleted: true,
              updatedAtMillis: Math.max(0, Math.round(bonus.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            }
          : toBonusUpdatePayload(bonus, false);
        try {
          await updateDoc(ref, updatePayload);
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toBonusCreatePayload(bonus, deleted));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toBonusCreatePayload(bonus, deleted));
        this.knownRemoteBonuses.add(bonus.syncId);
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushManualHoliday(uid: string, holiday: ManualHolidayEntity, deleted: boolean): Promise<void> {
    const path = `users/${uid}/manual_holidays/${holiday.dateIso}`;
    const ref = doc(db, path);
    try {
      if (!this.knownRemoteHolidays.has(holiday.dateIso) && (await this.checkDocExistsSafely(ref))) {
        this.knownRemoteHolidays.add(holiday.dateIso);
      }

      if (this.knownRemoteHolidays.has(holiday.dateIso)) {
        const updatePayload = deleted
          ? {
              deleted: true,
              updatedAtMillis: Math.max(0, Math.round(holiday.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            }
          : {
              holiday: Boolean(holiday.isHoliday),
              label: (holiday.label || 'Feriado especial').slice(0, 150),
              deleted: false,
              updatedAtMillis: Math.max(0, Math.round(holiday.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            };
        try {
          await updateDoc(ref, updatePayload);
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toManualHolidayPayload(holiday, deleted));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toManualHolidayPayload(holiday, deleted));
        this.knownRemoteHolidays.add(holiday.dateIso);
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushTariffConfig(uid: string, tariff: TariffConfig): Promise<void> {
    const path = `users/${uid}/settings/tariff_config`;
    const ref = doc(db, path);
    try {
      if (!this.knownRemoteTariff && (await this.checkDocExistsSafely(ref))) {
        this.knownRemoteTariff = true;
      }

      if (this.knownRemoteTariff) {
        try {
          await updateDoc(ref, toTariffPayload(tariff));
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toTariffPayload(tariff));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toTariffPayload(tariff));
        this.knownRemoteTariff = true;
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushOrdersBatch(uid: string, orders: OrderEntity[]): Promise<void> {
    for (let i = 0; i < orders.length; i += 400) {
      const chunk = orders.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const order of chunk) {
        const ref = doc(db, `users/${uid}/orders/${order.syncId}`);
        if (this.knownRemoteOrders.has(order.syncId)) {
          batch.update(ref, toOrderUpdatePayload(order, false));
        } else {
          batch.set(ref, toOrderCreatePayload(order, false));
          this.knownRemoteOrders.add(order.syncId);
        }
      }
      try {
        await batch.commit();
      } catch (e) {
        handleFirestoreError(e, OperationType.WRITE, `users/${uid}/orders`);
      }
    }
    const now = Date.now();
    saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
    this.onStatusChanged({ lastCloudSyncMillis: now });
  }

  async pushWalletMovement(
    uid: string,
    movement: WalletMovementEntity,
    deleted: boolean
  ): Promise<void> {
    const path = `users/${uid}/wallet_movements/${movement.syncId}`;
    const ref = doc(db, path);
    try {
      if (
        !this.knownRemoteWalletMovements.has(movement.syncId) &&
        (await this.checkDocExistsSafely(ref))
      ) {
        this.knownRemoteWalletMovements.add(movement.syncId);
      }

      if (this.knownRemoteWalletMovements.has(movement.syncId)) {
        const updatePayload = deleted
          ? {
              deleted: true,
              updatedAtMillis: Math.max(0, Math.round(movement.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            }
          : toWalletMovementUpdatePayload(movement, false);
        try {
          await updateDoc(ref, updatePayload);
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toWalletMovementCreatePayload(movement, deleted));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toWalletMovementCreatePayload(movement, deleted));
        this.knownRemoteWalletMovements.add(movement.syncId);
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushReceivedPayment(
    uid: string,
    payment: ReceivedPaymentEntity,
    deleted: boolean
  ): Promise<void> {
    const path = `users/${uid}/received_payments/${payment.syncId}`;
    const ref = doc(db, path);
    try {
      if (
        !this.knownRemoteReceivedPayments.has(payment.syncId) &&
        (await this.checkDocExistsSafely(ref))
      ) {
        this.knownRemoteReceivedPayments.add(payment.syncId);
      }

      if (this.knownRemoteReceivedPayments.has(payment.syncId)) {
        const updatePayload = deleted
          ? {
              deleted: true,
              updatedAtMillis: Math.max(0, Math.round(payment.updatedAtMillis)),
              updatedAt: serverTimestamp(),
            }
          : toReceivedPaymentUpdatePayload(payment, false);
        try {
          await updateDoc(ref, updatePayload);
        } catch (updateErr) {
          if (isNotFoundError(updateErr)) {
            await setDoc(ref, toReceivedPaymentCreatePayload(payment, deleted));
          } else {
            throw updateErr;
          }
        }
      } else {
        await setDoc(ref, toReceivedPaymentCreatePayload(payment, deleted));
        this.knownRemoteReceivedPayments.add(payment.syncId);
      }
      const now = Date.now();
      saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
      this.onStatusChanged({ lastCloudSyncMillis: now });
    } catch (e) {
      handleFirestoreError(e, OperationType.WRITE, path);
    }
  }

  async pushWalletMovementsBatch(
    uid: string,
    movements: WalletMovementEntity[]
  ): Promise<void> {
    if (movements.length === 0) return;
    for (let i = 0; i < movements.length; i += 400) {
      const chunk = movements.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const m of chunk) {
        const ref = doc(db, `users/${uid}/wallet_movements/${m.syncId}`);
        if (this.knownRemoteWalletMovements.has(m.syncId)) {
          batch.update(ref, toWalletMovementUpdatePayload(m, false));
        } else {
          batch.set(ref, toWalletMovementCreatePayload(m, false));
          this.knownRemoteWalletMovements.add(m.syncId);
        }
      }
      try {
        await batch.commit();
      } catch (e) {
        handleFirestoreError(e, OperationType.WRITE, `users/${uid}/wallet_movements`);
      }
    }
    const now = Date.now();
    saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
    this.onStatusChanged({ lastCloudSyncMillis: now });
  }

  async pushReceivedPaymentsBatch(
    uid: string,
    payments: ReceivedPaymentEntity[]
  ): Promise<void> {
    if (payments.length === 0) return;
    for (let i = 0; i < payments.length; i += 400) {
      const chunk = payments.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const p of chunk) {
        const ref = doc(db, `users/${uid}/received_payments/${p.syncId}`);
        if (this.knownRemoteReceivedPayments.has(p.syncId)) {
          batch.update(ref, toReceivedPaymentUpdatePayload(p, false));
        } else {
          batch.set(ref, toReceivedPaymentCreatePayload(p, false));
          this.knownRemoteReceivedPayments.add(p.syncId);
        }
      }
      try {
        await batch.commit();
      } catch (e) {
        handleFirestoreError(e, OperationType.WRITE, `users/${uid}/received_payments`);
      }
    }
    const now = Date.now();
    saveSyncPrefs({ syncedUserUid: uid, lastCloudSyncMillis: now });
    this.onStatusChanged({ lastCloudSyncMillis: now });
  }
}
