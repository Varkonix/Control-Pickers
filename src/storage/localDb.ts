import {
  DEFAULT_ORDER_FORM_DRAFT,
  DEFAULT_TARIFF_CONFIG,
  type BonusEntity,
  type DailyNoteEntity,
  type ManualHolidayEntity,
  type OrderEntity,
  type OrderFormDraft,
  type ReceivedPaymentEntity,
  type SyncPrefs,
  type SyncTombstoneEntity,
  type TariffConfig,
  type TombstoneEntityType,
  type WalletMovementEntity,
} from '../types/models';

const DB_NAME = 'control_pickers_db';
const DB_VERSION = 3;

const PREFS_KEY = 'control_pickers_prefs';
const SYNC_PREFS_KEY = 'control_pickers_sync_prefs';
const DRAFT_KEY = 'control_pickers_order_draft';

export const STORE_ORDERS = 'orders';
export const STORE_DAILY_NOTES = 'daily_notes';
export const STORE_BONUSES = 'bonuses';
export const STORE_MANUAL_HOLIDAYS = 'manual_holidays';
export const STORE_TOMBSTONES = 'sync_tombstones';
export const STORE_WALLET_MOVEMENTS = 'wallet_movements';
export const STORE_RECEIVED_PAYMENTS = 'received_payments';

export interface LocalSnapshotData {
  orders: OrderEntity[];
  dailyNotes: DailyNoteEntity[];
  bonuses: BonusEntity[];
  manualHolidays: ManualHolidayEntity[];
  walletMovements: WalletMovementEntity[];
  receivedPayments: ReceivedPaymentEntity[];
  tombstones: SyncTombstoneEntity[];
  tariffConfig: TariffConfig;
  syncPrefs: SyncPrefs;
  draft: OrderFormDraft;
}

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_ORDERS)) {
        const os = db.createObjectStore(STORE_ORDERS, { keyPath: 'id', autoIncrement: true });
        os.createIndex('dateIso', 'dateIso', { unique: false });
        os.createIndex('timestampMillis', 'timestampMillis', { unique: false });
        os.createIndex('syncId', 'syncId', { unique: true });
      }
      if (!db.objectStoreNames.contains(STORE_DAILY_NOTES)) {
        db.createObjectStore(STORE_DAILY_NOTES, { keyPath: 'dateIso' });
      }
      if (!db.objectStoreNames.contains(STORE_BONUSES)) {
        const bs = db.createObjectStore(STORE_BONUSES, { keyPath: 'id', autoIncrement: true });
        bs.createIndex('syncId', 'syncId', { unique: true });
      }
      if (!db.objectStoreNames.contains(STORE_MANUAL_HOLIDAYS)) {
        db.createObjectStore(STORE_MANUAL_HOLIDAYS, { keyPath: 'dateIso' });
      }
      if (!db.objectStoreNames.contains(STORE_TOMBSTONES)) {
        db.createObjectStore(STORE_TOMBSTONES, { keyPath: ['entityType', 'syncId'] });
      }
      if (!db.objectStoreNames.contains(STORE_WALLET_MOVEMENTS)) {
        const ws = db.createObjectStore(STORE_WALLET_MOVEMENTS, {
          keyPath: 'id',
          autoIncrement: true,
        });
        ws.createIndex('syncId', 'syncId', { unique: true });
        ws.createIndex('timestampMillis', 'timestampMillis', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_RECEIVED_PAYMENTS)) {
        const ps = db.createObjectStore(STORE_RECEIVED_PAYMENTS, {
          keyPath: 'id',
          autoIncrement: true,
        });
        ps.createIndex('syncId', 'syncId', { unique: true });
        ps.createIndex('dateIso', 'dateIso', { unique: false });
        ps.createIndex('timestampMillis', 'timestampMillis', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function loadTariffConfig(): TariffConfig {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_TARIFF_CONFIG };
    const parsed = JSON.parse(raw) as Partial<TariffConfig>;
    return {
      weekdayBaseClp: typeof parsed.weekdayBaseClp === 'number' ? Math.max(0, Math.round(parsed.weekdayBaseClp)) : DEFAULT_TARIFF_CONFIG.weekdayBaseClp,
      weekendHolidayBaseClp: typeof parsed.weekendHolidayBaseClp === 'number' ? Math.max(0, Math.round(parsed.weekendHolidayBaseClp)) : DEFAULT_TARIFF_CONFIG.weekendHolidayBaseClp,
      skuValueClp: typeof parsed.skuValueClp === 'number' ? Math.max(0, Math.round(parsed.skuValueClp)) : DEFAULT_TARIFF_CONFIG.skuValueClp,
      minSkuCount: typeof parsed.minSkuCount === 'number' ? Math.max(1, Math.round(parsed.minSkuCount)) : DEFAULT_TARIFF_CONFIG.minSkuCount,
      retentionPercent: typeof parsed.retentionPercent === 'number' ? Math.min(100, Math.max(0, parsed.retentionPercent)) : DEFAULT_TARIFF_CONFIG.retentionPercent,
      paymentPeriodType:
        parsed.paymentPeriodType === 'WEEKLY_MONDAY' ||
        parsed.paymentPeriodType === 'BIWEEKLY_1_15_16_END' ||
        parsed.paymentPeriodType === 'MONTHLY_1'
          ? parsed.paymentPeriodType
          : DEFAULT_TARIFF_CONFIG.paymentPeriodType,
      wizardCompleted: Boolean(parsed.wizardCompleted),
      lastBackupMillis: typeof parsed.lastBackupMillis === 'number' ? parsed.lastBackupMillis : null,
      preferGrossProminent: Boolean(parsed.preferGrossProminent),
      updatedAtMillis: typeof parsed.updatedAtMillis === 'number' ? parsed.updatedAtMillis : 0,
    };
  } catch {
    return { ...DEFAULT_TARIFF_CONFIG };
  }
}

export function saveTariffConfig(config: TariffConfig): void {
  localStorage.setItem(PREFS_KEY, JSON.stringify(config));
}

export function loadSyncPrefs(): SyncPrefs {
  try {
    const raw = localStorage.getItem(SYNC_PREFS_KEY);
    if (!raw) return { syncedUserUid: null, lastCloudSyncMillis: null };
    const parsed = JSON.parse(raw) as Partial<SyncPrefs>;
    return {
      syncedUserUid: typeof parsed.syncedUserUid === 'string' ? parsed.syncedUserUid : null,
      lastCloudSyncMillis: typeof parsed.lastCloudSyncMillis === 'number' ? parsed.lastCloudSyncMillis : null,
    };
  } catch {
    return { syncedUserUid: null, lastCloudSyncMillis: null };
  }
}

export function saveSyncPrefs(prefs: SyncPrefs): void {
  localStorage.setItem(SYNC_PREFS_KEY, JSON.stringify(prefs));
}

export function loadOrderFormDraft(): OrderFormDraft {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return { ...DEFAULT_ORDER_FORM_DRAFT };
    const parsed = JSON.parse(raw) as Partial<OrderFormDraft>;
    return {
      shift: parsed.shift === 'AM' || parsed.shift === 'PM' || parsed.shift === 'FULL' ? parsed.shift : null,
      orderCode: typeof parsed.orderCode === 'string' ? parsed.orderCode : '',
      skuText: typeof parsed.skuText === 'string' ? parsed.skuText : '',
      note: typeof parsed.note === 'string' ? parsed.note : '',
    };
  } catch {
    return { ...DEFAULT_ORDER_FORM_DRAFT };
  }
}

export function saveOrderFormDraft(draft: OrderFormDraft): void {
  localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
}

export async function loadAllLocalData(): Promise<LocalSnapshotData> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(
      [
        STORE_ORDERS,
        STORE_DAILY_NOTES,
        STORE_BONUSES,
        STORE_MANUAL_HOLIDAYS,
        STORE_WALLET_MOVEMENTS,
        STORE_RECEIVED_PAYMENTS,
        STORE_TOMBSTONES,
      ],
      'readonly'
    );
    const [
      orders,
      dailyNotes,
      bonuses,
      manualHolidays,
      walletMovements,
      receivedPayments,
      tombstones,
    ] = await Promise.all([
      idbReq<OrderEntity[]>(tx.objectStore(STORE_ORDERS).getAll()),
      idbReq<DailyNoteEntity[]>(tx.objectStore(STORE_DAILY_NOTES).getAll()),
      idbReq<BonusEntity[]>(tx.objectStore(STORE_BONUSES).getAll()),
      idbReq<ManualHolidayEntity[]>(tx.objectStore(STORE_MANUAL_HOLIDAYS).getAll()),
      idbReq<WalletMovementEntity[]>(tx.objectStore(STORE_WALLET_MOVEMENTS).getAll()),
      idbReq<ReceivedPaymentEntity[]>(tx.objectStore(STORE_RECEIVED_PAYMENTS).getAll()),
      idbReq<SyncTombstoneEntity[]>(tx.objectStore(STORE_TOMBSTONES).getAll()),
    ]);
    await txDone(tx);

    return {
      orders,
      dailyNotes,
      bonuses: bonuses.sort((a, b) => b.createdAtMillis - a.createdAtMillis || b.id - a.id),
      manualHolidays,
      walletMovements,
      receivedPayments,
      tombstones,
      tariffConfig: loadTariffConfig(),
      syncPrefs: loadSyncPrefs(),
      draft: loadOrderFormDraft(),
    };
  } finally {
    db.close();
  }
}

export async function dbInsertOrder(orderWithoutId: Omit<OrderEntity, 'id'>): Promise<OrderEntity> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_ORDERS, STORE_TOMBSTONES], 'readwrite');
    const store = tx.objectStore(STORE_ORDERS);
    const key = await idbReq<IDBValidKey>(store.add(orderWithoutId));
    tx.objectStore(STORE_TOMBSTONES).delete(['ORDER', orderWithoutId.syncId]);
    await txDone(tx);
    return { ...orderWithoutId, id: Number(key) };
  } finally {
    db.close();
  }
}

export async function dbUpdateOrder(order: OrderEntity): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_ORDERS], 'readwrite');
    tx.objectStore(STORE_ORDERS).put(order);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbPutOrdersBulk(orders: OrderEntity[]): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_ORDERS], 'readwrite');
    const store = tx.objectStore(STORE_ORDERS);
    for (const o of orders) {
      store.put(o);
    }
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbDeleteOrderById(id: number, syncId: string, deletedAtMillis: number): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_ORDERS, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_ORDERS).delete(id);
    const tomb: SyncTombstoneEntity = { entityType: 'ORDER', syncId, deletedAtMillis };
    tx.objectStore(STORE_TOMBSTONES).put(tomb);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbUpsertDailyNote(note: DailyNoteEntity): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_DAILY_NOTES, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_DAILY_NOTES).put(note);
    tx.objectStore(STORE_TOMBSTONES).delete(['DAILY_NOTE', note.dateIso]);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbDeleteDailyNote(dateIso: string, deletedAtMillis: number): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_DAILY_NOTES, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_DAILY_NOTES).delete(dateIso);
    tx.objectStore(STORE_TOMBSTONES).put({
      entityType: 'DAILY_NOTE',
      syncId: dateIso,
      deletedAtMillis,
    } satisfies SyncTombstoneEntity);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbInsertBonus(bonusWithoutId: Omit<BonusEntity, 'id'>): Promise<BonusEntity> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_BONUSES, STORE_TOMBSTONES], 'readwrite');
    const key = await idbReq<IDBValidKey>(tx.objectStore(STORE_BONUSES).add(bonusWithoutId));
    tx.objectStore(STORE_TOMBSTONES).delete(['BONUS', bonusWithoutId.syncId]);
    await txDone(tx);
    return { ...bonusWithoutId, id: Number(key) };
  } finally {
    db.close();
  }
}

export async function dbUpdateBonus(bonus: BonusEntity): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_BONUSES], 'readwrite');
    tx.objectStore(STORE_BONUSES).put(bonus);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbDeleteBonus(id: number, syncId: string, deletedAtMillis: number): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_BONUSES, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_BONUSES).delete(id);
    tx.objectStore(STORE_TOMBSTONES).put({
      entityType: 'BONUS',
      syncId,
      deletedAtMillis,
    } satisfies SyncTombstoneEntity);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbUpsertManualHoliday(holiday: ManualHolidayEntity): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_MANUAL_HOLIDAYS, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_MANUAL_HOLIDAYS).put(holiday);
    tx.objectStore(STORE_TOMBSTONES).delete(['MANUAL_HOLIDAY', holiday.dateIso]);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbDeleteManualHoliday(dateIso: string, deletedAtMillis: number): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_MANUAL_HOLIDAYS, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_MANUAL_HOLIDAYS).delete(dateIso);
    tx.objectStore(STORE_TOMBSTONES).put({
      entityType: 'MANUAL_HOLIDAY',
      syncId: dateIso,
      deletedAtMillis,
    } satisfies SyncTombstoneEntity);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbInsertWalletMovement(
  movementWithoutId: Omit<WalletMovementEntity, 'id'>
): Promise<WalletMovementEntity> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_WALLET_MOVEMENTS, STORE_TOMBSTONES], 'readwrite');
    const key = await idbReq<IDBValidKey>(
      tx.objectStore(STORE_WALLET_MOVEMENTS).add(movementWithoutId)
    );
    tx.objectStore(STORE_TOMBSTONES).delete(['WALLET_MOVEMENT', movementWithoutId.syncId]);
    await txDone(tx);
    return { ...movementWithoutId, id: Number(key) };
  } finally {
    db.close();
  }
}

export async function dbUpsertWalletMovementBySyncId(
  movementWithoutId: Omit<WalletMovementEntity, 'id'>
): Promise<WalletMovementEntity> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_WALLET_MOVEMENTS, STORE_TOMBSTONES], 'readwrite');
    const store = tx.objectStore(STORE_WALLET_MOVEMENTS);
    const existing = await idbReq<WalletMovementEntity | undefined>(
      store.index('syncId').get(movementWithoutId.syncId)
    );
    tx.objectStore(STORE_TOMBSTONES).delete(['WALLET_MOVEMENT', movementWithoutId.syncId]);
    if (existing) {
      const updated: WalletMovementEntity = { ...movementWithoutId, id: existing.id };
      store.put(updated);
      await txDone(tx);
      return updated;
    } else {
      const key = await idbReq<IDBValidKey>(store.add(movementWithoutId));
      await txDone(tx);
      return { ...movementWithoutId, id: Number(key) };
    }
  } finally {
    db.close();
  }
}

export async function dbUpdateWalletMovement(movement: WalletMovementEntity): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_WALLET_MOVEMENTS], 'readwrite');
    tx.objectStore(STORE_WALLET_MOVEMENTS).put(movement);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbDeleteWalletMovement(
  id: number,
  syncId: string,
  deletedAtMillis: number
): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_WALLET_MOVEMENTS, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_WALLET_MOVEMENTS).delete(id);
    tx.objectStore(STORE_TOMBSTONES).put({
      entityType: 'WALLET_MOVEMENT',
      syncId,
      deletedAtMillis,
    } satisfies SyncTombstoneEntity);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbInsertReceivedPayment(
  paymentWithoutId: Omit<ReceivedPaymentEntity, 'id'>
): Promise<ReceivedPaymentEntity> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_RECEIVED_PAYMENTS, STORE_TOMBSTONES], 'readwrite');
    const key = await idbReq<IDBValidKey>(
      tx.objectStore(STORE_RECEIVED_PAYMENTS).add(paymentWithoutId)
    );
    tx.objectStore(STORE_TOMBSTONES).delete(['RECEIVED_PAYMENT', paymentWithoutId.syncId]);
    await txDone(tx);
    return { ...paymentWithoutId, id: Number(key) };
  } finally {
    db.close();
  }
}

export async function dbUpdateReceivedPayment(
  payment: ReceivedPaymentEntity
): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_RECEIVED_PAYMENTS], 'readwrite');
    tx.objectStore(STORE_RECEIVED_PAYMENTS).put(payment);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbDeleteReceivedPayment(
  id: number,
  syncId: string,
  deletedAtMillis: number
): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_RECEIVED_PAYMENTS, STORE_TOMBSTONES], 'readwrite');
    tx.objectStore(STORE_RECEIVED_PAYMENTS).delete(id);
    tx.objectStore(STORE_TOMBSTONES).put({
      entityType: 'RECEIVED_PAYMENT',
      syncId,
      deletedAtMillis,
    } satisfies SyncTombstoneEntity);
    await txDone(tx);
  } finally {
    db.close();
  }
}

export async function dbReplaceAllFromBackupOrSync(params: {
  orders: Omit<OrderEntity, 'id'>[] | OrderEntity[];
  dailyNotes: DailyNoteEntity[];
  bonuses: Omit<BonusEntity, 'id'>[] | BonusEntity[];
  manualHolidays: ManualHolidayEntity[];
  walletMovements?: Array<Omit<WalletMovementEntity, 'id'> | WalletMovementEntity>;
  receivedPayments?: Array<Omit<ReceivedPaymentEntity, 'id'> | ReceivedPaymentEntity>;
  tombstonesToPut?: SyncTombstoneEntity[];
  tombstoneKeysToDelete?: Array<{ entityType: TombstoneEntityType; syncId: string }>;
  clearAllFirst?: boolean;
}): Promise<{
  orders: OrderEntity[];
  dailyNotes: DailyNoteEntity[];
  bonuses: BonusEntity[];
  manualHolidays: ManualHolidayEntity[];
  walletMovements: WalletMovementEntity[];
  receivedPayments: ReceivedPaymentEntity[];
  tombstones: SyncTombstoneEntity[];
}> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(
      [
        STORE_ORDERS,
        STORE_DAILY_NOTES,
        STORE_BONUSES,
        STORE_MANUAL_HOLIDAYS,
        STORE_WALLET_MOVEMENTS,
        STORE_RECEIVED_PAYMENTS,
        STORE_TOMBSTONES,
      ],
      'readwrite'
    );
    const orderStore = tx.objectStore(STORE_ORDERS);
    const noteStore = tx.objectStore(STORE_DAILY_NOTES);
    const bonusStore = tx.objectStore(STORE_BONUSES);
    const holidayStore = tx.objectStore(STORE_MANUAL_HOLIDAYS);
    const walletStore = tx.objectStore(STORE_WALLET_MOVEMENTS);
    const paymentStore = tx.objectStore(STORE_RECEIVED_PAYMENTS);
    const tombStore = tx.objectStore(STORE_TOMBSTONES);

    if (params.clearAllFirst) {
      orderStore.clear();
      noteStore.clear();
      bonusStore.clear();
      holidayStore.clear();
      walletStore.clear();
      paymentStore.clear();
    }

    for (const o of params.orders) {
      const clean = { ...o } as Record<string, unknown>;
      if (!('id' in clean) || !clean.id) {
        delete clean.id;
        orderStore.add(clean);
      } else {
        orderStore.put(clean);
      }
    }

    for (const n of params.dailyNotes) {
      noteStore.put(n);
    }

    for (const b of params.bonuses) {
      const clean = { ...b } as Record<string, unknown>;
      if (!('id' in clean) || !clean.id) {
        delete clean.id;
        bonusStore.add(clean);
      } else {
        bonusStore.put(clean);
      }
    }

    for (const h of params.manualHolidays) {
      holidayStore.put(h);
    }

    for (const w of params.walletMovements ?? []) {
      const clean = { ...w } as Record<string, unknown>;
      if (!('id' in clean) || !clean.id) {
        delete clean.id;
        walletStore.add(clean);
      } else {
        walletStore.put(clean);
      }
    }

    for (const p of params.receivedPayments ?? []) {
      const clean = { ...p } as Record<string, unknown>;
      if (!('id' in clean) || !clean.id) {
        delete clean.id;
        paymentStore.add(clean);
      } else {
        paymentStore.put(clean);
      }
    }

    if (params.tombstoneKeysToDelete) {
      for (const k of params.tombstoneKeysToDelete) {
        tombStore.delete([k.entityType, k.syncId]);
      }
    }
    if (params.tombstonesToPut) {
      for (const t of params.tombstonesToPut) {
        tombStore.put(t);
      }
    }

    await txDone(tx);

    const readTx = db.transaction(
      [
        STORE_ORDERS,
        STORE_DAILY_NOTES,
        STORE_BONUSES,
        STORE_MANUAL_HOLIDAYS,
        STORE_WALLET_MOVEMENTS,
        STORE_RECEIVED_PAYMENTS,
        STORE_TOMBSTONES,
      ],
      'readonly'
    );
    const [
      orders,
      dailyNotes,
      bonuses,
      manualHolidays,
      walletMovements,
      receivedPayments,
      tombstones,
    ] = await Promise.all([
      idbReq<OrderEntity[]>(readTx.objectStore(STORE_ORDERS).getAll()),
      idbReq<DailyNoteEntity[]>(readTx.objectStore(STORE_DAILY_NOTES).getAll()),
      idbReq<BonusEntity[]>(readTx.objectStore(STORE_BONUSES).getAll()),
      idbReq<ManualHolidayEntity[]>(readTx.objectStore(STORE_MANUAL_HOLIDAYS).getAll()),
      idbReq<WalletMovementEntity[]>(readTx.objectStore(STORE_WALLET_MOVEMENTS).getAll()),
      idbReq<ReceivedPaymentEntity[]>(readTx.objectStore(STORE_RECEIVED_PAYMENTS).getAll()),
      idbReq<SyncTombstoneEntity[]>(readTx.objectStore(STORE_TOMBSTONES).getAll()),
    ]);
    await txDone(readTx);

    return {
      orders,
      dailyNotes,
      bonuses: bonuses.sort((a, b) => b.createdAtMillis - a.createdAtMillis || b.id - a.id),
      manualHolidays,
      walletMovements,
      receivedPayments,
      tombstones,
    };
  } finally {
    db.close();
  }
}

export async function dbApplyCloudSyncMutations(params: {
  upsertOrders: Array<Omit<OrderEntity, 'id'> & { id?: number }>;
  deleteOrderIds: number[];
  upsertNotes: DailyNoteEntity[];
  deleteNoteDates: string[];
  upsertBonuses: Array<Omit<BonusEntity, 'id'> & { id?: number }>;
  deleteBonusIds: number[];
  upsertHolidays: ManualHolidayEntity[];
  deleteHolidayDates: string[];
  upsertWalletMovements?: Array<Omit<WalletMovementEntity, 'id'> & { id?: number }>;
  deleteWalletMovementIds?: number[];
  upsertReceivedPayments?: Array<Omit<ReceivedPaymentEntity, 'id'> & { id?: number }>;
  deleteReceivedPaymentIds?: number[];
  putTombstones: SyncTombstoneEntity[];
  deleteTombstones?: Array<{ entityType: TombstoneEntityType; syncId: string }>;
}): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(
      [
        STORE_ORDERS,
        STORE_DAILY_NOTES,
        STORE_BONUSES,
        STORE_MANUAL_HOLIDAYS,
        STORE_WALLET_MOVEMENTS,
        STORE_RECEIVED_PAYMENTS,
        STORE_TOMBSTONES,
      ],
      'readwrite'
    );
    const orderStore = tx.objectStore(STORE_ORDERS);
    const noteStore = tx.objectStore(STORE_DAILY_NOTES);
    const bonusStore = tx.objectStore(STORE_BONUSES);
    const holidayStore = tx.objectStore(STORE_MANUAL_HOLIDAYS);
    const walletStore = tx.objectStore(STORE_WALLET_MOVEMENTS);
    const paymentStore = tx.objectStore(STORE_RECEIVED_PAYMENTS);
    const tombStore = tx.objectStore(STORE_TOMBSTONES);

    for (const id of params.deleteOrderIds) orderStore.delete(id);
    for (const o of params.upsertOrders) {
      const clone = { ...o };
      if (!clone.id) {
        delete clone.id;
        orderStore.add(clone);
      } else {
        orderStore.put(clone);
      }
    }

    for (const d of params.deleteNoteDates) noteStore.delete(d);
    for (const n of params.upsertNotes) noteStore.put(n);

    for (const id of params.deleteBonusIds) bonusStore.delete(id);
    for (const b of params.upsertBonuses) {
      const clone = { ...b };
      if (!clone.id) {
        delete clone.id;
        bonusStore.add(clone);
      } else {
        bonusStore.put(clone);
      }
    }

    for (const d of params.deleteHolidayDates) holidayStore.delete(d);
    for (const h of params.upsertHolidays) holidayStore.put(h);

    for (const id of params.deleteWalletMovementIds ?? []) walletStore.delete(id);
    for (const w of params.upsertWalletMovements ?? []) {
      const clone = { ...w };
      if (!clone.id) {
        delete clone.id;
        walletStore.add(clone);
      } else {
        walletStore.put(clone);
      }
    }

    for (const id of params.deleteReceivedPaymentIds ?? []) paymentStore.delete(id);
    for (const p of params.upsertReceivedPayments ?? []) {
      const clone = { ...p };
      if (!clone.id) {
        delete clone.id;
        paymentStore.add(clone);
      } else {
        paymentStore.put(clone);
      }
    }

    if (params.deleteTombstones) {
      for (const k of params.deleteTombstones) tombStore.delete([k.entityType, k.syncId]);
    }
    for (const t of params.putTombstones) tombStore.put(t);

    await txDone(tx);
  } finally {
    db.close();
  }
}
