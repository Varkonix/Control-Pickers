import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  buildDaySummary,
  buildPaymentCycleSummary,
  buildStatsOverview,
  buildWeekSummary,
  calculateOrderValues,
  formatClp,
  recalculateOrderEntity,
} from '../domain/calculations';
import {
  buildChileTimestamp,
  getChileNowParts,
  msUntilChileNextMidnight,
  resolveDateTariffInfo,
  weekMondayIso,
  type ChileNowParts,
} from '../domain/chileCalendar';
import {
  buildLinkedWalletSyncId,
  evaluateWithdrawal,
  INT32_MAX,
  summarizeWallet,
  type WalletSummary,
} from '../domain/walletEngine';
import { trackOrderSaved, trackReceiptScanUsed } from '../firebase/analytics';
import { CloudSyncManager, hasPendingAuthRedirect } from '../firebase/cloudSync';
import { auth } from '../firebase/firebaseApp';
import {
  dbDeleteBonus,
  dbDeleteDailyNote,
  dbDeleteManualHoliday,
  dbDeleteOrderById,
  dbDeleteReceivedPayment,
  dbDeleteWalletMovement,
  dbInsertBonus,
  dbInsertOrder,
  dbInsertReceivedPayment,
  dbInsertWalletMovement,
  dbPutOrdersBulk,
  dbReplaceAllFromBackupOrSync,
  dbUpdateBonus,
  dbUpdateOrder,
  dbUpdateReceivedPayment,
  dbUpdateWalletMovement,
  dbUpsertDailyNote,
  dbUpsertManualHoliday,
  dbUpsertWalletMovementBySyncId,
  generateUuid,
  loadAllLocalData,
  loadOrderFormDraft,
  loadSyncPrefs,
  saveOrderFormDraft,
  saveTariffConfig,
} from '../storage/localDb';
import {
  DEFAULT_ORDER_FORM_DRAFT,
  DEFAULT_TARIFF_CONFIG,
  type BonusEntity,
  type BonusScopeType,
  type DailyNoteEntity,
  type DaySummary,
  type ManualHolidayEntity,
  type OrderEntity,
  type OrderFormDraft,
  type PaymentCycleSummary,
  type PaymentPeriodType,
  type ReceiptScanState,
  type ReceivedPaymentEntity,
  type ShiftType,
  type StatsOverview,
  type SyncStatusState,
  type SyncTombstoneEntity,
  type TariffConfig,
  type WalletMovementEntity,
  type WeekSummary,
  type WithdrawalDiscountType,
  type WithdrawalStatus,
} from '../types/models';
import type { BackupPayloadV1 } from '../utils/exportBackup';
import {
  analyzeReceiptWithRetry,
  preprocessReceiptImage,
  type ProcessedImagePayload,
} from '../utils/imageProcessor';

interface AppContextValue {
  isLoading: boolean;
  liveNow: ChileNowParts;
  liveDate: string;
  selectedEntryDate: string;
  setSelectedEntryDate: (dateIso: string) => void;
  selectedWeekMonday: string;
  setSelectedWeekMonday: (mondayIso: string) => void;
  resetToToday: () => void;

  tariffConfig: TariffConfig;
  orders: OrderEntity[];
  dailyNotes: DailyNoteEntity[];
  bonuses: BonusEntity[];
  manualHolidays: ManualHolidayEntity[];
  walletMovements: WalletMovementEntity[];
  receivedPayments: ReceivedPaymentEntity[];
  tombstones: SyncTombstoneEntity[];
  walletSummary: WalletSummary;
  manualHolidaysByDate: Map<string, ManualHolidayEntity>;
  dailyNotesByDate: Map<string, DailyNoteEntity>;

  todaySummary: DaySummary;
  selectedWeekSummary: WeekSummary;
  allDaySummaries: DaySummary[];
  paymentCycleSummary: PaymentCycleSummary;
  statsOverview: StatsOverview;
  getWeekSummaryForMonday: (mondayIso: string) => WeekSummary;

  // Draft & receipt scanner
  draft: OrderFormDraft;
  updateDraft: (patch: Partial<OrderFormDraft>) => void;
  flushDraft: () => void;
  receiptScanState: ReceiptScanState;
  scanReceiptFile: (file: Blob) => Promise<void>;
  retryLastReceiptScan: () => Promise<void>;
  clearReceiptScan: () => void;

  // CRUD actions
  completeWizard: (config: Partial<TariffConfig>) => Promise<void>;
  skipWizard: () => Promise<void>;
  addOrder: (params: {
    dateIso: string;
    orderCode: string;
    skuCount: number;
    note: string;
    shift: ShiftType | null;
    hour?: number;
    minute?: number;
  }) => Promise<OrderEntity>;
  updateOrder: (params: {
    order: OrderEntity;
    orderCode: string;
    skuCount: number;
    note: string;
    shift: ShiftType | null;
    hour: number;
    minute: number;
  }) => Promise<void>;
  deleteOrder: (order: OrderEntity) => Promise<void>;
  saveDailyNote: (dateIso: string, noteText: string) => Promise<void>;
  saveBonus: (params: {
    editingBonus: BonusEntity | null;
    scopeType: BonusScopeType;
    targetDateIso: string;
    title: string;
    amountClp: number;
    isGross: boolean;
    note: string;
  }) => Promise<void>;
  deleteBonus: (bonus: BonusEntity) => Promise<void>;
  toggleManualHoliday: (dateIso: string, enabled: boolean) => Promise<void>;
  saveTariffConfigChanges: (
    nextConfig: TariffConfig,
    recalculateExistingOrders: boolean
  ) => Promise<void>;
  updatePaymentPeriodType: (periodType: PaymentPeriodType) => Promise<void>;

  // Wallet actions
  addWalletIncome: (params: { amountClp: number; timestampMillis?: number }) => Promise<boolean>;
  withdrawFromWallet: (params: {
    amountText: string;
    discountType: WithdrawalDiscountType;
    percentageText: string;
    fixedDiscountText: string;
    timestampMillis?: number;
    withdrawalStatus?: WithdrawalStatus;
    receivedAmountClp?: number;
    receivedAtMillis?: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  markWithdrawalReceived: (params: {
    movement: WalletMovementEntity;
    receivedAmountClp: number;
    receivedAtMillis: number;
    isCorrection?: boolean;
  }) => Promise<boolean>;
  undoWithdrawalReceived: (movement: WalletMovementEntity) => Promise<boolean>;
  adjustWalletBalance: (
    targetBalanceClp: number,
    timestampMillis?: number
  ) => Promise<{ ok: boolean; created: boolean; diff: number }>;
  updateWalletMovementAmount: (
    movement: WalletMovementEntity,
    newAmountClp: number
  ) => Promise<boolean>;
  deleteWalletMovement: (movement: WalletMovementEntity) => Promise<void>;

  // Received payments actions
  addReceivedPayment: (params: {
    amountClp: number;
    timestampMillis: number;
    dateIso: string;
    note: string;
  }) => Promise<ReceivedPaymentEntity | null>;
  linkPaymentToWallet: (payment: ReceivedPaymentEntity) => Promise<boolean>;
  updateReceivedPayment: (params: {
    payment: ReceivedPaymentEntity;
    amountClp: number;
    timestampMillis: number;
    dateIso: string;
    note: string;
  }) => Promise<boolean>;
  deleteReceivedPayment: (payment: ReceivedPaymentEntity) => Promise<void>;

  markBackupExported: (millis: number) => void;
  restoreFromBackup: (backup: BackupPayloadV1) => Promise<void>;

  // Cloud sync
  syncState: SyncStatusState;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  syncNow: () => Promise<void>;
  confirmPendingMerge: () => Promise<void>;
  cancelPendingMerge: () => Promise<void>;

  // Snackbar
  snackbarMessage: string | null;
  showSnackbar: (msg: string) => void;
  dismissSnackbar: () => void;
}

const AppStateContext = createContext<AppContextValue | null>(null);

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [isLoading, setIsLoading] = useState(true);
  const [liveNow, setLiveNow] = useState<ChileNowParts>(() => getChileNowParts());
  const liveDate = liveNow.dateIso;

  const [selectedEntryDate, setSelectedEntryDate] = useState<string>(() => getChileNowParts().dateIso);
  const [selectedWeekMonday, setSelectedWeekMonday] = useState<string>(() =>
    weekMondayIso(getChileNowParts().dateIso)
  );

  const [tariffConfig, setTariffConfig] = useState<TariffConfig>(DEFAULT_TARIFF_CONFIG);
  const [orders, setOrders] = useState<OrderEntity[]>([]);
  const [dailyNotes, setDailyNotes] = useState<DailyNoteEntity[]>([]);
  const [bonuses, setBonuses] = useState<BonusEntity[]>([]);
  const [manualHolidays, setManualHolidays] = useState<ManualHolidayEntity[]>([]);
  const [walletMovements, setWalletMovements] = useState<WalletMovementEntity[]>([]);
  const [receivedPayments, setReceivedPayments] = useState<ReceivedPaymentEntity[]>([]);
  const [tombstones, setTombstones] = useState<SyncTombstoneEntity[]>([]);

  const [draft, setDraft] = useState<OrderFormDraft>(() => loadOrderFormDraft());
  const draftRef = useRef<OrderFormDraft>(draft);
  const draftTimerRef = useRef<number | null>(null);

  const [receiptScanState, setReceiptScanState] = useState<ReceiptScanState>({ status: 'idle' });
  const lastScannedPayloadRef = useRef<ProcessedImagePayload | null>(null);

  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const snackbarTimerRef = useRef<number | null>(null);

  const [syncState, setSyncState] = useState<SyncStatusState>({
    phase: hasPendingAuthRedirect() ? 'CHECKING' : 'DISABLED',
    userUid: null,
    userEmail: null,
    userName: null,
    lastCloudSyncMillis: loadSyncPrefs().lastCloudSyncMillis,
    statusDetail: hasPendingAuthRedirect() ? 'Conectando con Google...' : null,
    errorMessage: null,
    pendingConflict: null,
  });

  const syncStateRef = useRef(syncState);
  syncStateRef.current = syncState;

  const prevLiveDateRef = useRef<string>(liveDate);

  const showSnackbar = useCallback((msg: string) => {
    setSnackbarMessage(msg);
    if (snackbarTimerRef.current) window.clearTimeout(snackbarTimerRef.current);
    snackbarTimerRef.current = window.setTimeout(() => {
      setSnackbarMessage(null);
    }, 3400);
  }, []);

  const showSnackbarRef = useRef(showSnackbar);
  showSnackbarRef.current = showSnackbar;

  const dismissSnackbar = useCallback(() => {
    if (snackbarTimerRef.current) window.clearTimeout(snackbarTimerRef.current);
    setSnackbarMessage(null);
  }, []);

  const reloadLocalSnapshot = useCallback(async () => {
    const snap = await loadAllLocalData();
    setOrders(snap.orders);
    setDailyNotes(snap.dailyNotes);
    setBonuses(snap.bonuses);
    setManualHolidays(snap.manualHolidays);
    setWalletMovements(snap.walletMovements);
    setReceivedPayments(snap.receivedPayments);
    setTombstones(snap.tombstones);
    setTariffConfig(snap.tariffConfig);
  }, []);

  const cloudSyncRef = useRef<CloudSyncManager | null>(null);
  if (!cloudSyncRef.current) {
    cloudSyncRef.current = new CloudSyncManager(reloadLocalSnapshot, (patch) => {
      setSyncState((prev) => ({
        ...prev,
        ...patch,
      }));
    });
  }

  // Initial load from IndexedDB & DataStore
  useEffect(() => {
    let active = true;
    loadAllLocalData()
      .then((snap) => {
        if (!active) return;
        setOrders(snap.orders);
        setDailyNotes(snap.dailyNotes);
        setBonuses(snap.bonuses);
        setManualHolidays(snap.manualHolidays);
        setWalletMovements(snap.walletMovements);
        setReceivedPayments(snap.receivedPayments);
        setTombstones(snap.tombstones);
        setTariffConfig(snap.tariffConfig);
        setDraft(snap.draft);
        draftRef.current = snap.draft;
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Midnight & 30s live Chile clock ticker + visibility/focus resume check
  useEffect(() => {
    const checkTick = () => {
      const nextNow = getChileNowParts();
      setLiveNow(nextNow);
      const prevDate = prevLiveDateRef.current;
      if (nextNow.dateIso !== prevDate) {
        prevLiveDateRef.current = nextNow.dateIso;
        setSelectedEntryDate((curr) => (curr === prevDate ? nextNow.dateIso : curr));
        const prevMonday = weekMondayIso(prevDate);
        const nextMonday = weekMondayIso(nextNow.dateIso);
        setSelectedWeekMonday((curr) => (curr === prevMonday ? nextMonday : curr));
      }
    };

    const intervalId = window.setInterval(checkTick, 30000);
    let midnightTimeoutId = 0;

    const scheduleMidnight = () => {
      const delay = msUntilChileNextMidnight();
      midnightTimeoutId = window.setTimeout(() => {
        checkTick();
        scheduleMidnight();
      }, delay);
    };
    scheduleMidnight();

    const onResume = () => {
      if (document.visibilityState === 'visible') {
        checkTick();
      }
    };
    window.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', checkTick);

    return () => {
      window.clearInterval(intervalId);
      window.clearTimeout(midnightTimeoutId);
      window.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', checkTick);
    };
  }, []);

  // Firebase Auth redirect result handler + observer
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;
    let activeAuthUid: string | null = null;

    const applySignedInUser = (user: User) => {
      const prefs = loadSyncPrefs();
      setSyncState((prev) => ({
        ...prev,
        userUid: user.uid,
        userEmail: user.email,
        userName: user.displayName,
        lastCloudSyncMillis: prefs.lastCloudSyncMillis,
        errorMessage: null,
      }));
      if (activeAuthUid !== user.uid) {
        activeAuthUid = user.uid;
        void cloudSyncRef.current?.runInitialSync(user.uid);
      }
    };

    const applySignedOutState = () => {
      activeAuthUid = null;
      cloudSyncRef.current?.stopListeners();
      setSyncState((prev) => ({
        ...prev,
        phase: 'DISABLED',
        userUid: null,
        userEmail: null,
        userName: null,
        statusDetail: null,
        pendingConflict: null,
      }));
    };

    void (async () => {
      try {
        const res = await cloudSyncRef.current?.resolveRedirectResult();
        if (!active) return;

        const initialUser = res?.user ?? auth.currentUser;
        if (initialUser) {
          applySignedInUser(initialUser);
        } else {
          applySignedOutState();
        }
      } catch (err: unknown) {
        if (!active) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'No se pudo completar el inicio de sesión con Google.';
        activeAuthUid = null;
        setSyncState((prev) => ({
          ...prev,
          phase: 'DISABLED',
          userUid: null,
          userEmail: null,
          userName: null,
          statusDetail: null,
          errorMessage: msg,
          pendingConflict: null,
        }));
        showSnackbarRef.current(msg);
      }

      if (!active) return;

      unsub = onAuthStateChanged(auth, (user) => {
        if (!active) return;
        if (user) {
          applySignedInUser(user);
        } else {
          applySignedOutState();
        }
      });
    })();

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, []);

  // Draft persistence with 250ms debounce & flush on pagehide
  const flushDraft = useCallback(() => {
    if (draftTimerRef.current) {
      window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    saveOrderFormDraft(draftRef.current);
  }, []);

  const updateDraft = useCallback((patch: Partial<OrderFormDraft>) => {
    setDraft((prev) => {
      const next = { ...prev, ...patch };
      draftRef.current = next;
      if (draftTimerRef.current) window.clearTimeout(draftTimerRef.current);
      draftTimerRef.current = window.setTimeout(() => {
        saveOrderFormDraft(draftRef.current);
      }, 250);
      return next;
    });
  }, []);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushDraft();
    };
    window.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', flushDraft);
    return () => {
      flushDraft();
      window.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', flushDraft);
    };
  }, [flushDraft]);

  const manualHolidaysByDate = useMemo(() => {
    const map = new Map<string, ManualHolidayEntity>();
    for (const h of manualHolidays) {
      if (h.isHoliday) map.set(h.dateIso, h);
    }
    return map;
  }, [manualHolidays]);

  const dailyNotesByDate = useMemo(() => {
    const map = new Map<string, DailyNoteEntity>();
    for (const n of dailyNotes) {
      if (n.note.trim()) map.set(n.dateIso, n);
    }
    return map;
  }, [dailyNotes]);

  const todaySummary = useMemo(() => {
    return buildDaySummary({
      dateIso: selectedEntryDate,
      orders: orders.filter((o) => o.dateIso === selectedEntryDate),
      dayBonuses: bonuses.filter(
        (b) => b.scopeType === 'DAY' && b.targetKey === selectedEntryDate
      ),
      dailyNote: dailyNotesByDate.get(selectedEntryDate) ?? null,
      manualHolidays: manualHolidaysByDate,
      fallbackRetentionPercent: tariffConfig.retentionPercent,
    });
  }, [
    selectedEntryDate,
    orders,
    bonuses,
    dailyNotesByDate,
    manualHolidaysByDate,
    tariffConfig.retentionPercent,
  ]);

  const getWeekSummaryForMonday = useCallback(
    (mondayIso: string) =>
      buildWeekSummary({
        mondayIso,
        todayIso: liveDate,
        orders,
        bonuses,
        dailyNotesByDate,
        manualHolidays: manualHolidaysByDate,
        fallbackRetentionPercent: tariffConfig.retentionPercent,
      }),
    [liveDate, orders, bonuses, dailyNotesByDate, manualHolidaysByDate, tariffConfig.retentionPercent]
  );

  const selectedWeekSummary = useMemo(
    () => getWeekSummaryForMonday(selectedWeekMonday),
    [getWeekSummaryForMonday, selectedWeekMonday]
  );

  const allDaySummaries = useMemo(() => {
    const dateSet = new Set<string>();
    for (const o of orders) dateSet.add(o.dateIso);
    for (const b of bonuses) {
      if (b.scopeType === 'DAY') dateSet.add(b.targetKey);
    }
    for (const n of dailyNotes) {
      if (n.note.trim()) dateSet.add(n.dateIso);
    }

    const sortedDates = Array.from(dateSet).sort((a, b) => b.localeCompare(a));
    return sortedDates.map((dateIso) =>
      buildDaySummary({
        dateIso,
        orders: orders.filter((o) => o.dateIso === dateIso),
        dayBonuses: bonuses.filter((b) => b.scopeType === 'DAY' && b.targetKey === dateIso),
        dailyNote: dailyNotesByDate.get(dateIso) ?? null,
        manualHolidays: manualHolidaysByDate,
        fallbackRetentionPercent: tariffConfig.retentionPercent,
      })
    );
  }, [orders, bonuses, dailyNotes, dailyNotesByDate, manualHolidaysByDate, tariffConfig.retentionPercent]);

  const paymentCycleSummary = useMemo(
    () =>
      buildPaymentCycleSummary({
        referenceDateIso: liveDate,
        config: tariffConfig,
        orders,
        bonuses,
      }),
    [liveDate, tariffConfig, orders, bonuses]
  );

  const walletSummary = useMemo(() => summarizeWallet(walletMovements), [walletMovements]);

  const statsOverview = useMemo(
    () =>
      buildStatsOverview({
        allDaySummaries,
        orders,
        fallbackRetentionPercent: tariffConfig.retentionPercent,
      }),
    [allDaySummaries, orders, tariffConfig.retentionPercent]
  );

  const resetToToday = useCallback(() => {
    const today = getChileNowParts().dateIso;
    setSelectedEntryDate(today);
    setSelectedWeekMonday(weekMondayIso(today));
  }, []);

  const canPushToCloud = () => {
    const s = syncStateRef.current;
    return Boolean(s.userUid && s.phase !== 'AWAITING_CONFIRMATION');
  };

  // Receipt scanning
  const executeScanPayload = useCallback(
    async (payload: ProcessedImagePayload) => {
      try {
        const result = await analyzeReceiptWithRetry(payload, (message, attempt) => {
          setReceiptScanState({ status: 'loading', message, attempt });
        });

        setReceiptScanState({
          status: 'success',
          products: result.products,
          orderCode: result.orderCode,
          skuCount: result.skuCount,
        });

        const patch: Partial<OrderFormDraft> = {};
        if (result.orderCode) patch.orderCode = result.orderCode;
        if (result.skuCount > 0) patch.skuText = String(result.skuCount);
        if (Object.keys(patch).length > 0) {
          updateDraft(patch);
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error al leer la boleta.';
        setReceiptScanState({
          status: 'error',
          message: msg,
          canRetry: Boolean(lastScannedPayloadRef.current),
        });
      }
    },
    [updateDraft]
  );

  const scanReceiptFile = useCallback(
    async (file: Blob) => {
      trackReceiptScanUsed();
      setReceiptScanState({ status: 'loading', message: 'Leyendo boleta...', attempt: 1 });
      try {
        const payload = await preprocessReceiptImage(file);
        lastScannedPayloadRef.current = payload;
        await executeScanPayload(payload);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'No se pudo procesar la imagen.';
        setReceiptScanState({
          status: 'error',
          message: msg,
          canRetry: Boolean(lastScannedPayloadRef.current),
        });
      }
    },
    [executeScanPayload]
  );

  const retryLastReceiptScan = useCallback(async () => {
    if (!lastScannedPayloadRef.current) return;
    await executeScanPayload(lastScannedPayloadRef.current);
  }, [executeScanPayload]);

  const clearReceiptScan = useCallback(() => {
    setReceiptScanState({ status: 'idle' });
  }, []);

  // Wizard
  const saveTariffToLocalAndCloud = useCallback(async (next: TariffConfig) => {
    saveTariffConfig(next);
    setTariffConfig(next);
    if (canPushToCloud() && syncStateRef.current.userUid) {
      void cloudSyncRef.current?.pushTariffConfig(syncStateRef.current.userUid, next);
    }
  }, []);

  const completeWizard = useCallback(
    async (partial: Partial<TariffConfig>) => {
      const next: TariffConfig = {
        ...tariffConfig,
        ...partial,
        weekdayBaseClp: Math.max(0, Math.round(partial.weekdayBaseClp ?? tariffConfig.weekdayBaseClp)),
        weekendHolidayBaseClp: Math.max(
          0,
          Math.round(partial.weekendHolidayBaseClp ?? tariffConfig.weekendHolidayBaseClp)
        ),
        skuValueClp: Math.max(0, Math.round(partial.skuValueClp ?? tariffConfig.skuValueClp)),
        minSkuCount: Math.max(1, Math.round(partial.minSkuCount ?? tariffConfig.minSkuCount)),
        retentionPercent: Math.min(
          100,
          Math.max(0, partial.retentionPercent ?? tariffConfig.retentionPercent)
        ),
        wizardCompleted: true,
        updatedAtMillis: Date.now(),
      };
      await saveTariffToLocalAndCloud(next);
    },
    [tariffConfig, saveTariffToLocalAndCloud]
  );

  const skipWizard = useCallback(async () => {
    const next: TariffConfig = {
      ...DEFAULT_TARIFF_CONFIG,
      wizardCompleted: true,
      updatedAtMillis: Date.now(),
    };
    await saveTariffToLocalAndCloud(next);
  }, [saveTariffToLocalAndCloud]);

  // Orders CRUD
  const addOrder = useCallback(
    async (params: {
      dateIso: string;
      orderCode: string;
      skuCount: number;
      note: string;
      shift: ShiftType | null;
      hour?: number;
      minute?: number;
    }): Promise<OrderEntity> => {
      const now = Date.now();
      const timestampMillis =
        typeof params.hour === 'number' && typeof params.minute === 'number'
          ? buildChileTimestamp(params.dateIso, params.hour, params.minute)
          : params.dateIso === liveDate
            ? now
            : buildChileTimestamp(params.dateIso, 14, 0);

      const tariffInfo = resolveDateTariffInfo(params.dateIso, manualHolidaysByDate);
      const calc = calculateOrderValues({
        skuCount: params.skuCount,
        isHolidayOrWeekend: tariffInfo.usesHolidayWeekendTariff,
        weekdayBaseClp: tariffConfig.weekdayBaseClp,
        weekendHolidayBaseClp: tariffConfig.weekendHolidayBaseClp,
        skuValueClp: tariffConfig.skuValueClp,
        minSkuCount: tariffConfig.minSkuCount,
        retentionPercent: tariffConfig.retentionPercent,
      });

      const created = await dbInsertOrder({
        dateIso: params.dateIso,
        timestampMillis,
        orderCode: params.orderCode.trim().replace(/\D+/g, ''),
        skuCount: params.skuCount,
        note: params.note.trim(),
        shift: params.shift,
        appliedBaseClp: calc.appliedBaseClp,
        appliedSkuValueClp: tariffConfig.skuValueClp,
        appliedMinSku: Math.max(1, tariffConfig.minSkuCount),
        appliedRetentionPercent: tariffConfig.retentionPercent,
        isHolidayOrWeekend: tariffInfo.usesHolidayWeekendTariff,
        grossClp: calc.grossClp,
        estimatedRetentionClp: calc.estimatedRetentionClp,
        estimatedNetClp: calc.estimatedNetClp,
        syncId: generateUuid(),
        updatedAtMillis: now,
      });

      setOrders((prev) => [...prev, created]);
      trackOrderSaved();

      if (canPushToCloud() && syncStateRef.current.userUid) {
        void cloudSyncRef.current?.pushOrder(syncStateRef.current.userUid, created, false);
      }

      return created;
    },
    [liveDate, manualHolidaysByDate, tariffConfig]
  );

  const updateOrder = useCallback(
    async (params: {
      order: OrderEntity;
      orderCode: string;
      skuCount: number;
      note: string;
      shift: ShiftType | null;
      hour: number;
      minute: number;
    }) => {
      const o = params.order;
      const calc = calculateOrderValues({
        skuCount: params.skuCount,
        isHolidayOrWeekend: o.isHolidayOrWeekend,
        weekdayBaseClp: o.appliedBaseClp,
        weekendHolidayBaseClp: o.appliedBaseClp,
        skuValueClp: o.appliedSkuValueClp,
        minSkuCount: o.appliedMinSku,
        retentionPercent: o.appliedRetentionPercent,
      });

      const updated: OrderEntity = {
        ...o,
        orderCode: params.orderCode.trim().replace(/\D+/g, ''),
        skuCount: params.skuCount,
        note: params.note.trim(),
        shift: params.shift,
        timestampMillis: buildChileTimestamp(o.dateIso, params.hour, params.minute),
        grossClp: calc.grossClp,
        estimatedRetentionClp: calc.estimatedRetentionClp,
        estimatedNetClp: calc.estimatedNetClp,
        updatedAtMillis: Date.now(),
      };

      await dbUpdateOrder(updated);
      setOrders((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));

      if (canPushToCloud() && syncStateRef.current.userUid) {
        void cloudSyncRef.current?.pushOrder(syncStateRef.current.userUid, updated, false);
      }
      showSnackbar(`Pedido actualizado (${formatClp(updated.estimatedNetClp)} neto est.)`);
    },
    [showSnackbar]
  );

  const deleteOrder = useCallback(
    async (order: OrderEntity) => {
      const now = Date.now();
      await dbDeleteOrderById(order.id, order.syncId, now);
      setOrders((prev) => prev.filter((item) => item.id !== order.id));
      setTombstones((prev) => [
        ...prev.filter((t) => !(t.entityType === 'ORDER' && t.syncId === order.syncId)),
        { entityType: 'ORDER', syncId: order.syncId, deletedAtMillis: now },
      ]);
      if (canPushToCloud() && syncStateRef.current.userUid) {
        void cloudSyncRef.current?.pushOrder(
          syncStateRef.current.userUid,
          { ...order, updatedAtMillis: now },
          true
        );
      }
      showSnackbar('Pedido eliminado');
    },
    [showSnackbar]
  );

  // Daily note CRUD
  const saveDailyNote = useCallback(
    async (dateIso: string, noteText: string) => {
      const trimmed = noteText.trim();
      const now = Date.now();
      if (!trimmed) {
        await dbDeleteDailyNote(dateIso, now);
        setDailyNotes((prev) => prev.filter((n) => n.dateIso !== dateIso));
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushDailyNote(
            syncStateRef.current.userUid,
            { dateIso, note: '', updatedAtMillis: now },
            true
          );
        }
        showSnackbar('Observación del día eliminada');
      } else {
        const entity: DailyNoteEntity = {
          dateIso,
          note: trimmed,
          updatedAtMillis: now,
        };
        await dbUpsertDailyNote(entity);
        setDailyNotes((prev) => [
          ...prev.filter((n) => n.dateIso !== dateIso),
          entity,
        ]);
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushDailyNote(syncStateRef.current.userUid, entity, false);
        }
        showSnackbar('Observación guardada');
      }
    },
    [showSnackbar]
  );

  // Bonus CRUD
  const saveBonus = useCallback(
    async (params: {
      editingBonus: BonusEntity | null;
      scopeType: BonusScopeType;
      targetDateIso: string;
      title: string;
      amountClp: number;
      isGross: boolean;
      note: string;
    }) => {
      const now = Date.now();
      if (params.editingBonus) {
        const prev = params.editingBonus;
        const targetKey =
          prev.scopeType === params.scopeType
            ? prev.targetKey
            : params.scopeType === 'WEEK'
              ? weekMondayIso(params.targetDateIso)
              : params.targetDateIso;

        const updated: BonusEntity = {
          ...prev,
          scopeType: params.scopeType,
          targetKey,
          title: params.title.trim(),
          amountClp: Math.max(0, Math.round(params.amountClp)),
          isGross: params.isGross,
          note: params.note.trim(),
          updatedAtMillis: now,
        };
        await dbUpdateBonus(updated);
        setBonuses((list) => list.map((b) => (b.id === updated.id ? updated : b)));
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushBonus(syncStateRef.current.userUid, updated, false);
        }
        showSnackbar('Bono actualizado');
      } else {
        const targetKey =
          params.scopeType === 'WEEK'
            ? weekMondayIso(params.targetDateIso)
            : params.targetDateIso;
        const created = await dbInsertBonus({
          scopeType: params.scopeType,
          targetKey,
          title: params.title.trim(),
          amountClp: Math.max(0, Math.round(params.amountClp)),
          isGross: params.isGross,
          note: params.note.trim(),
          createdAtMillis: now,
          syncId: generateUuid(),
          updatedAtMillis: now,
        });
        setBonuses((list) => [created, ...list]);
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushBonus(syncStateRef.current.userUid, created, false);
        }
        showSnackbar('Bono agregado');
      }
    },
    [showSnackbar]
  );

  const deleteBonus = useCallback(
    async (bonus: BonusEntity) => {
      const now = Date.now();
      await dbDeleteBonus(bonus.id, bonus.syncId, now);
      setBonuses((list) => list.filter((b) => b.id !== bonus.id));
      if (canPushToCloud() && syncStateRef.current.userUid) {
        void cloudSyncRef.current?.pushBonus(
          syncStateRef.current.userUid,
          { ...bonus, updatedAtMillis: now },
          true
        );
      }
      showSnackbar('Bono eliminado');
    },
    [showSnackbar]
  );

  // Manual holidays
  const toggleManualHoliday = useCallback(
    async (dateIso: string, enabled: boolean) => {
      const now = Date.now();
      if (enabled) {
        const entity: ManualHolidayEntity = {
          dateIso,
          isHoliday: true,
          label: 'Feriado especial',
          updatedAtMillis: now,
        };
        await dbUpsertManualHoliday(entity);
        setManualHolidays((list) => [...list.filter((h) => h.dateIso !== dateIso), entity]);
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushManualHoliday(
            syncStateRef.current.userUid,
            entity,
            false
          );
        }
        showSnackbar('Día marcado como festivo');
      } else {
        await dbDeleteManualHoliday(dateIso, now);
        setManualHolidays((list) => list.filter((h) => h.dateIso !== dateIso));
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushManualHoliday(
            syncStateRef.current.userUid,
            { dateIso, isHoliday: false, label: 'Feriado especial', updatedAtMillis: now },
            true
          );
        }
        showSnackbar('Marca de festivo removida');
      }
    },
    [showSnackbar]
  );

  // Settings save
  const saveTariffConfigChanges = useCallback(
    async (nextConfig: TariffConfig, recalculateExistingOrders: boolean) => {
      const normalized: TariffConfig = {
        ...nextConfig,
        weekdayBaseClp: Math.max(0, Math.round(nextConfig.weekdayBaseClp)),
        weekendHolidayBaseClp: Math.max(0, Math.round(nextConfig.weekendHolidayBaseClp)),
        skuValueClp: Math.max(0, Math.round(nextConfig.skuValueClp)),
        minSkuCount: Math.max(1, Math.round(nextConfig.minSkuCount)),
        retentionPercent: Math.min(100, Math.max(0, nextConfig.retentionPercent)),
        updatedAtMillis: Date.now(),
      };
      await saveTariffToLocalAndCloud(normalized);

      if (recalculateExistingOrders && orders.length > 0) {
        const recalculated = orders.map((o) =>
          recalculateOrderEntity(o, normalized, manualHolidaysByDate)
        );
        await dbPutOrdersBulk(recalculated);
        setOrders(recalculated);
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushOrdersBatch(
            syncStateRef.current.userUid,
            recalculated
          );
        }
        showSnackbar('Tarifas guardadas y pedidos recalculados');
      } else {
        showSnackbar('Configuración guardada');
      }
    },
    [orders, manualHolidaysByDate, saveTariffToLocalAndCloud, showSnackbar]
  );

  const updatePaymentPeriodType = useCallback(
    async (periodType: PaymentPeriodType) => {
      if (tariffConfig.paymentPeriodType === periodType) return;
      const next: TariffConfig = {
        ...tariffConfig,
        paymentPeriodType: periodType,
        updatedAtMillis: Date.now(),
      };
      await saveTariffToLocalAndCloud(next);
    },
    [tariffConfig, saveTariffToLocalAndCloud]
  );

  // Wallet actions
  const addWalletIncome = useCallback(
    async (params: { amountClp: number; timestampMillis?: number }): Promise<boolean> => {
      if (!Number.isInteger(params.amountClp) || params.amountClp <= 0) {
        showSnackbar('Ingresa un monto entero mayor a $0.');
        return false;
      }
      const now = Date.now();
      try {
        const created = await dbInsertWalletMovement({
          syncId: generateUuid(),
          type: 'INGRESO',
          amountClp: params.amountClp,
          timestampMillis: params.timestampMillis ?? now,
          linkedPaymentSyncId: null,
          discountClp: 0,
          netAmountClp: 0,
          updatedAtMillis: now,
        });
        setWalletMovements((prev) => [...prev, created]);
        setTombstones((prev) =>
          prev.filter(
            (t) => !(t.entityType === 'WALLET_MOVEMENT' && t.syncId === created.syncId)
          )
        );
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushWalletMovement(
            syncStateRef.current.userUid,
            created,
            false
          );
        }
        showSnackbar(`Ingreso de ${formatClp(created.amountClp)} agregado a Billetera`);
        return true;
      } catch {
        showSnackbar('No se pudo agregar el ingreso.');
        return false;
      }
    },
    [showSnackbar]
  );

  const withdrawFromWallet = useCallback(
    async (params: {
      amountText: string;
      discountType: WithdrawalDiscountType;
      percentageText: string;
      fixedDiscountText: string;
      timestampMillis?: number;
      withdrawalStatus?: WithdrawalStatus;
      receivedAmountClp?: number;
      receivedAtMillis?: number;
    }): Promise<{ ok: boolean; error?: string }> => {
      const availableBalanceClp = summarizeWallet(walletMovements).balanceClp;
      const evalRes = evaluateWithdrawal({
        amountText: params.amountText,
        availableBalanceClp,
        discountType: params.discountType,
        percentageText: params.percentageText,
        fixedDiscountText: params.fixedDiscountText,
      });

      if (
        !evalRes.isValid ||
        evalRes.amountClp === null ||
        evalRes.discountClp === null ||
        evalRes.netAmountClp === null
      ) {
        return { ok: false, error: 'Retiro inválido.' };
      }

      const now = Date.now();
      const txTimestamp = params.timestampMillis ?? now;
      const status: WithdrawalStatus = params.withdrawalStatus ?? 'EN_CAMINO';
      const isReceived = status === 'RECIBIDO';
      const receivedAmt =
        isReceived
          ? typeof params.receivedAmountClp === 'number' &&
            Number.isInteger(params.receivedAmountClp) &&
            params.receivedAmountClp >= 0
            ? params.receivedAmountClp
            : evalRes.netAmountClp
          : null;
      const receivedAt =
        isReceived
          ? typeof params.receivedAtMillis === 'number' &&
            Number.isInteger(params.receivedAtMillis) &&
            params.receivedAtMillis >= 0
            ? params.receivedAtMillis
            : txTimestamp
          : null;

      try {
        const created = await dbInsertWalletMovement({
          syncId: generateUuid(),
          type: 'RETIRO',
          amountClp: evalRes.amountClp,
          timestampMillis: txTimestamp,
          linkedPaymentSyncId: null,
          discountClp: evalRes.discountClp,
          netAmountClp: evalRes.netAmountClp,
          withdrawalStatus: status,
          receivedAmountClp: receivedAmt,
          receivedDifferenceClp:
            isReceived && receivedAmt !== null ? receivedAmt - evalRes.netAmountClp : null,
          receivedAtMillis: receivedAt,
          deliveryDurationMillis:
            isReceived && receivedAt !== null ? receivedAt - txTimestamp : null,
          updatedAtMillis: now,
        });
        setWalletMovements((prev) => [...prev, created]);
        setTombstones((prev) =>
          prev.filter(
            (t) => !(t.entityType === 'WALLET_MOVEMENT' && t.syncId === created.syncId)
          )
        );
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushWalletMovement(
            syncStateRef.current.userUid,
            created,
            false
          );
        }
        showSnackbar(
          isReceived
            ? `Retiro de ${formatClp(created.amountClp)} registrado como recibido`
            : `Retiro de ${formatClp(created.amountClp)} registrado (en camino)`
        );
        return { ok: true };
      } catch {
        showSnackbar('No se pudo registrar el retiro.');
        return { ok: false, error: 'No se pudo registrar el retiro.' };
      }
    },
    [walletMovements, showSnackbar]
  );

  const markWithdrawalReceived = useCallback(
    async (params: {
      movement: WalletMovementEntity;
      receivedAmountClp: number;
      receivedAtMillis: number;
      isCorrection?: boolean;
    }): Promise<boolean> => {
      const existing = walletMovements.find((m) => m.id === params.movement.id);
      if (!existing || existing.type !== 'RETIRO') {
        showSnackbar('El retiro no existe o ya fue eliminado.');
        return false;
      }
      if (
        !Number.isInteger(params.receivedAmountClp) ||
        params.receivedAmountClp < 0 ||
        params.receivedAmountClp > INT32_MAX
      ) {
        showSnackbar('Ingresa un monto recibido válido (0 o mayor).');
        return false;
      }
      if (!Number.isInteger(params.receivedAtMillis) || params.receivedAtMillis < 0) {
        showSnackbar('Fecha de recepción inválida.');
        return false;
      }

      const now = Date.now();
      const updated: WalletMovementEntity = {
        ...existing,
        withdrawalStatus: 'RECIBIDO',
        receivedAmountClp: params.receivedAmountClp,
        receivedDifferenceClp: params.receivedAmountClp - existing.netAmountClp,
        receivedAtMillis: params.receivedAtMillis,
        deliveryDurationMillis: params.receivedAtMillis - existing.timestampMillis,
        updatedAtMillis: now,
      };

      try {
        await dbUpdateWalletMovement(updated);
        setWalletMovements((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushWalletMovement(
            syncStateRef.current.userUid,
            updated,
            false
          );
        }
        showSnackbar(
          params.isCorrection ? 'Recepción del retiro corregida' : 'Retiro marcado como recibido'
        );
        return true;
      } catch {
        showSnackbar('No se pudo actualizar el retiro.');
        return false;
      }
    },
    [walletMovements, showSnackbar]
  );

  const undoWithdrawalReceived = useCallback(
    async (movement: WalletMovementEntity): Promise<boolean> => {
      const existing = walletMovements.find((m) => m.id === movement.id);
      if (!existing || existing.type !== 'RETIRO') {
        showSnackbar('El retiro no existe o ya fue eliminado.');
        return false;
      }

      const now = Date.now();
      const updated: WalletMovementEntity = {
        ...existing,
        withdrawalStatus: 'EN_CAMINO',
        receivedAmountClp: null,
        receivedDifferenceClp: null,
        receivedAtMillis: null,
        deliveryDurationMillis: null,
        updatedAtMillis: now,
      };

      try {
        await dbUpdateWalletMovement(updated);
        setWalletMovements((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushWalletMovement(
            syncStateRef.current.userUid,
            updated,
            false
          );
        }
        showSnackbar('Retiro devuelto a "En camino"');
        return true;
      } catch {
        showSnackbar('No se pudo deshacer la recepción del retiro.');
        return false;
      }
    },
    [walletMovements, showSnackbar]
  );

  const adjustWalletBalance = useCallback(
    async (
      targetBalanceClp: number,
      timestampMillis?: number
    ): Promise<{ ok: boolean; created: boolean; diff: number }> => {
      if (!Number.isInteger(targetBalanceClp) || targetBalanceClp < 0) {
        showSnackbar('El saldo real no puede ser negativo.');
        return { ok: false, created: false, diff: 0 };
      }
      const currentBalanceClp = summarizeWallet(walletMovements).balanceClp;
      const diff = targetBalanceClp - currentBalanceClp;
      if (diff === 0) {
        showSnackbar(`El saldo ya coincide con ${formatClp(targetBalanceClp)}`);
        return { ok: true, created: false, diff: 0 };
      }

      const now = Date.now();
      try {
        const created = await dbInsertWalletMovement({
          syncId: generateUuid(),
          type: 'AJUSTE',
          amountClp: diff,
          timestampMillis: timestampMillis ?? now,
          linkedPaymentSyncId: null,
          discountClp: 0,
          netAmountClp: 0,
          updatedAtMillis: now,
        });
        setWalletMovements((prev) => [...prev, created]);
        setTombstones((prev) =>
          prev.filter(
            (t) => !(t.entityType === 'WALLET_MOVEMENT' && t.syncId === created.syncId)
          )
        );
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushWalletMovement(
            syncStateRef.current.userUid,
            created,
            false
          );
        }
        showSnackbar(`Saldo actualizado a ${formatClp(targetBalanceClp)}`);
        return { ok: true, created: true, diff };
      } catch {
        showSnackbar('No se pudo ajustar el saldo.');
        return { ok: false, created: false, diff: 0 };
      }
    },
    [walletMovements, showSnackbar]
  );

  const updateWalletMovementAmount = useCallback(
    async (movement: WalletMovementEntity, newAmountClp: number): Promise<boolean> => {
      const existing = walletMovements.find((m) => m.id === movement.id);
      if (!existing) {
        showSnackbar('El movimiento no existe o ya fue eliminado.');
        return false;
      }
      if (!Number.isInteger(newAmountClp)) {
        showSnackbar('Monto inválido');
        return false;
      }
      if ((existing.type === 'INGRESO' || existing.type === 'RETIRO') && newAmountClp <= 0) {
        showSnackbar('El monto debe ser un entero mayor a $0.');
        return false;
      }
      if (existing.type === 'AJUSTE' && newAmountClp === 0) {
        showSnackbar('El ajuste debe ser distinto de $0.');
        return false;
      }

      const discountClp =
        existing.type === 'RETIRO'
          ? Math.min(newAmountClp, Math.max(0, existing.discountClp))
          : 0;
      const netAmountClp =
        existing.type === 'RETIRO' ? Math.max(0, newAmountClp - discountClp) : 0;
      const receivedDifferenceClp =
        existing.type === 'RETIRO' && typeof existing.receivedAmountClp === 'number'
          ? existing.receivedAmountClp - netAmountClp
          : (existing.receivedDifferenceClp ?? null);

      const updated: WalletMovementEntity = {
        ...existing,
        amountClp: newAmountClp,
        discountClp,
        netAmountClp,
        receivedDifferenceClp,
        updatedAtMillis: Date.now(),
      };

      await dbUpdateWalletMovement(updated);
      setWalletMovements((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      if (canPushToCloud() && syncStateRef.current.userUid) {
        void cloudSyncRef.current?.pushWalletMovement(
          syncStateRef.current.userUid,
          updated,
          false
        );
      }
      showSnackbar('Movimiento actualizado');
      return true;
    },
    [walletMovements, showSnackbar]
  );

  const deleteWalletMovement = useCallback(
    async (movement: WalletMovementEntity) => {
      const existing = walletMovements.find((m) => m.id === movement.id);
      if (!existing) {
        showSnackbar('El movimiento no existe o ya fue eliminado.');
        return;
      }
      const now = Date.now();
      await dbDeleteWalletMovement(existing.id, existing.syncId, now);
      setWalletMovements((prev) => prev.filter((m) => m.id !== existing.id));
      setTombstones((prev) => [
        ...prev.filter(
          (t) => !(t.entityType === 'WALLET_MOVEMENT' && t.syncId === existing.syncId)
        ),
        { entityType: 'WALLET_MOVEMENT', syncId: existing.syncId, deletedAtMillis: now },
      ]);
      if (canPushToCloud() && syncStateRef.current.userUid) {
        void cloudSyncRef.current?.pushWalletMovement(
          syncStateRef.current.userUid,
          { ...existing, updatedAtMillis: now },
          true
        );
      }
      showSnackbar('Movimiento eliminado');
    },
    [walletMovements, showSnackbar]
  );

  // Received payments actions
  const addReceivedPayment = useCallback(
    async (params: {
      amountClp: number;
      timestampMillis: number;
      dateIso: string;
      note: string;
    }): Promise<ReceivedPaymentEntity | null> => {
      if (!Number.isInteger(params.amountClp) || params.amountClp < 1) {
        showSnackbar('No se pudo registrar el pago.');
        return null;
      }
      const now = Date.now();
      try {
        const created = await dbInsertReceivedPayment({
          syncId: generateUuid(),
          amountClp: params.amountClp,
          timestampMillis: params.timestampMillis,
          dateIso: params.dateIso,
          note: params.note.trim().slice(0, 300),
          updatedAtMillis: now,
        });
        setReceivedPayments((prev) => [...prev, created]);
        setTombstones((prev) =>
          prev.filter(
            (t) => !(t.entityType === 'RECEIVED_PAYMENT' && t.syncId === created.syncId)
          )
        );
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushReceivedPayment(
            syncStateRef.current.userUid,
            created,
            false
          );
        }
        showSnackbar(`Pago recibido de ${formatClp(created.amountClp)} guardado`);
        return created;
      } catch {
        showSnackbar('No se pudo registrar el pago.');
        return null;
      }
    },
    [showSnackbar]
  );

  const linkPaymentToWallet = useCallback(
    async (payment: ReceivedPaymentEntity): Promise<boolean> => {
      const paymentSyncId = payment.syncId?.trim();
      if (!paymentSyncId) {
        showSnackbar('Identificador de pago inválido.');
        return false;
      }
      const now = Date.now();
      const linkedSyncId = buildLinkedWalletSyncId(paymentSyncId);
      try {
        const upserted = await dbUpsertWalletMovementBySyncId({
          syncId: linkedSyncId,
          type: 'INGRESO',
          amountClp: payment.amountClp,
          timestampMillis: payment.timestampMillis,
          linkedPaymentSyncId: paymentSyncId,
          discountClp: 0,
          netAmountClp: 0,
          updatedAtMillis: now,
        });
        setWalletMovements((prev) => [
          ...prev.filter((m) => m.syncId !== upserted.syncId && m.id !== upserted.id),
          upserted,
        ]);
        setTombstones((prev) =>
          prev.filter(
            (t) => !(t.entityType === 'WALLET_MOVEMENT' && t.syncId === upserted.syncId)
          )
        );
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushWalletMovement(
            syncStateRef.current.userUid,
            upserted,
            false
          );
        }
        showSnackbar(`Ingreso de ${formatClp(payment.amountClp)} agregado a Billetera`);
        return true;
      } catch {
        showSnackbar('No se pudo agregar el pago a Billetera.');
        return false;
      }
    },
    [showSnackbar]
  );

  const updateReceivedPayment = useCallback(
    async (params: {
      payment: ReceivedPaymentEntity;
      amountClp: number;
      timestampMillis: number;
      dateIso: string;
      note: string;
    }): Promise<boolean> => {
      const existing = receivedPayments.find((p) => p.id === params.payment.id);
      if (!existing) {
        showSnackbar('El pago recibido no existe o ya fue eliminado.');
        return false;
      }
      if (!Number.isInteger(params.amountClp) || params.amountClp < 1) {
        showSnackbar('No se pudo actualizar el pago.');
        return false;
      }
      const now = Date.now();
      const updatedPayment: ReceivedPaymentEntity = {
        ...existing,
        amountClp: params.amountClp,
        timestampMillis: params.timestampMillis,
        dateIso: params.dateIso,
        note: params.note.trim().slice(0, 300),
        updatedAtMillis: now,
      };
      try {
        await dbUpdateReceivedPayment(updatedPayment);
        setReceivedPayments((prev) =>
          prev.map((p) => (p.id === updatedPayment.id ? updatedPayment : p))
        );
        if (canPushToCloud() && syncStateRef.current.userUid) {
          void cloudSyncRef.current?.pushReceivedPayment(
            syncStateRef.current.userUid,
            updatedPayment,
            false
          );
        }

        const expectedLinkedSyncId = buildLinkedWalletSyncId(existing.syncId);
        const linkedMovement = walletMovements.find(
          (m) =>
            m.linkedPaymentSyncId === existing.syncId || m.syncId === expectedLinkedSyncId
        );
        if (linkedMovement) {
          const updatedMovement: WalletMovementEntity = {
            ...linkedMovement,
            amountClp: updatedPayment.amountClp,
            timestampMillis: updatedPayment.timestampMillis,
            linkedPaymentSyncId: existing.syncId,
            updatedAtMillis: now,
          };
          await dbUpdateWalletMovement(updatedMovement);
          setWalletMovements((prev) =>
            prev.map((m) => (m.id === updatedMovement.id ? updatedMovement : m))
          );
          if (canPushToCloud() && syncStateRef.current.userUid) {
            void cloudSyncRef.current?.pushWalletMovement(
              syncStateRef.current.userUid,
              updatedMovement,
              false
            );
          }
        }

        showSnackbar('Pago recibido actualizado');
        return true;
      } catch {
        showSnackbar('No se pudo actualizar el pago.');
        return false;
      }
    },
    [receivedPayments, walletMovements, showSnackbar]
  );

  const deleteReceivedPayment = useCallback(
    async (payment: ReceivedPaymentEntity) => {
      const existing = receivedPayments.find((p) => p.id === payment.id);
      if (!existing) {
        showSnackbar('El pago recibido no existe o ya fue eliminado.');
        return;
      }
      const now = Date.now();
      await dbDeleteReceivedPayment(existing.id, existing.syncId, now);
      setReceivedPayments((prev) => prev.filter((p) => p.id !== existing.id));

      const expectedLinkedSyncId = buildLinkedWalletSyncId(existing.syncId);
      const linkedMovement = walletMovements.find(
        (m) =>
          m.linkedPaymentSyncId === existing.syncId || m.syncId === expectedLinkedSyncId
      );

      if (linkedMovement) {
        await dbDeleteWalletMovement(linkedMovement.id, linkedMovement.syncId, now);
        setWalletMovements((prev) => prev.filter((m) => m.id !== linkedMovement.id));
      }

      setTombstones((prev) => {
        const next = prev.filter(
          (t) =>
            !(t.entityType === 'RECEIVED_PAYMENT' && t.syncId === existing.syncId) &&
            !(
              linkedMovement &&
              t.entityType === 'WALLET_MOVEMENT' &&
              t.syncId === linkedMovement.syncId
            )
        );
        next.push({
          entityType: 'RECEIVED_PAYMENT',
          syncId: existing.syncId,
          deletedAtMillis: now,
        });
        if (linkedMovement) {
          next.push({
            entityType: 'WALLET_MOVEMENT',
            syncId: linkedMovement.syncId,
            deletedAtMillis: now,
          });
        }
        return next;
      });

      if (canPushToCloud() && syncStateRef.current.userUid) {
        const uid = syncStateRef.current.userUid;
        void cloudSyncRef.current?.pushReceivedPayment(
          uid,
          { ...existing, updatedAtMillis: now },
          true
        );
        if (linkedMovement) {
          void cloudSyncRef.current?.pushWalletMovement(
            uid,
            { ...linkedMovement, updatedAtMillis: now },
            true
          );
        }
      }

      showSnackbar('Pago recibido eliminado');
    },
    [receivedPayments, walletMovements, showSnackbar]
  );

  const markBackupExported = useCallback(
    (millis: number) => {
      const next = { ...tariffConfig, lastBackupMillis: millis };
      saveTariffConfig(next);
      setTariffConfig(next);
      showSnackbar('Respaldo JSON generado');
    },
    [tariffConfig, showSnackbar]
  );

  const restoreFromBackup = useCallback(
    async (backup: BackupPayloadV1) => {
      const now = Date.now();
      const restoredOrderSyncs = new Set(backup.orders.map((o) => o.syncId));
      const restoredNoteDates = new Set(backup.dailyNotes.map((n) => n.dateIso));
      const restoredBonusSyncs = new Set(backup.bonuses.map((b) => b.syncId));
      const restoredHolidayDates = new Set(backup.manualHolidays.map((h) => h.dateIso));
      const restoredWalletSyncs = new Set(backup.walletMovements.map((w) => w.syncId));
      const restoredPaymentSyncs = new Set(backup.receivedPayments.map((p) => p.syncId));

      const tombstonesToPut: SyncTombstoneEntity[] = [];
      const deletedOrders: OrderEntity[] = [];
      const deletedNotes: DailyNoteEntity[] = [];
      const deletedBonuses: BonusEntity[] = [];
      const deletedHolidays: ManualHolidayEntity[] = [];
      const deletedWalletMovements: WalletMovementEntity[] = [];
      const deletedReceivedPayments: ReceivedPaymentEntity[] = [];

      for (const o of orders) {
        if (!restoredOrderSyncs.has(o.syncId)) {
          tombstonesToPut.push({ entityType: 'ORDER', syncId: o.syncId, deletedAtMillis: now });
          deletedOrders.push({ ...o, updatedAtMillis: now });
        }
      }
      for (const n of dailyNotes) {
        if (!restoredNoteDates.has(n.dateIso)) {
          tombstonesToPut.push({
            entityType: 'DAILY_NOTE',
            syncId: n.dateIso,
            deletedAtMillis: now,
          });
          deletedNotes.push({ ...n, updatedAtMillis: now });
        }
      }
      for (const b of bonuses) {
        if (!restoredBonusSyncs.has(b.syncId)) {
          tombstonesToPut.push({ entityType: 'BONUS', syncId: b.syncId, deletedAtMillis: now });
          deletedBonuses.push({ ...b, updatedAtMillis: now });
        }
      }
      for (const h of manualHolidays) {
        if (!restoredHolidayDates.has(h.dateIso)) {
          tombstonesToPut.push({
            entityType: 'MANUAL_HOLIDAY',
            syncId: h.dateIso,
            deletedAtMillis: now,
          });
          deletedHolidays.push({ ...h, updatedAtMillis: now });
        }
      }
      for (const w of walletMovements) {
        if (!restoredWalletSyncs.has(w.syncId)) {
          tombstonesToPut.push({
            entityType: 'WALLET_MOVEMENT',
            syncId: w.syncId,
            deletedAtMillis: now,
          });
          deletedWalletMovements.push({ ...w, updatedAtMillis: now });
        }
      }
      for (const p of receivedPayments) {
        if (!restoredPaymentSyncs.has(p.syncId)) {
          tombstonesToPut.push({
            entityType: 'RECEIVED_PAYMENT',
            syncId: p.syncId,
            deletedAtMillis: now,
          });
          deletedReceivedPayments.push({ ...p, updatedAtMillis: now });
        }
      }

      const tombstoneKeysToDelete = [
        ...backup.orders.map((o) => ({ entityType: 'ORDER' as const, syncId: o.syncId })),
        ...backup.dailyNotes.map((n) => ({
          entityType: 'DAILY_NOTE' as const,
          syncId: n.dateIso,
        })),
        ...backup.bonuses.map((b) => ({ entityType: 'BONUS' as const, syncId: b.syncId })),
        ...backup.manualHolidays.map((h) => ({
          entityType: 'MANUAL_HOLIDAY' as const,
          syncId: h.dateIso,
        })),
        ...backup.walletMovements.map((w) => ({
          entityType: 'WALLET_MOVEMENT' as const,
          syncId: w.syncId,
        })),
        ...backup.receivedPayments.map((p) => ({
          entityType: 'RECEIVED_PAYMENT' as const,
          syncId: p.syncId,
        })),
      ];

      const replaced = await dbReplaceAllFromBackupOrSync({
        orders: backup.orders.map(({ id: _id, ...rest }) => rest),
        dailyNotes: backup.dailyNotes,
        bonuses: backup.bonuses.map(({ id: _id, ...rest }) => rest),
        manualHolidays: backup.manualHolidays,
        walletMovements: backup.walletMovements.map(({ id: _id, ...rest }) => rest),
        receivedPayments: backup.receivedPayments.map(({ id: _id, ...rest }) => rest),
        tombstonesToPut,
        tombstoneKeysToDelete,
        clearAllFirst: true,
      });

      const nextConfig: TariffConfig = {
        ...backup.tariffConfig,
        wizardCompleted: true,
        lastBackupMillis: now,
        updatedAtMillis: now,
      };
      saveTariffConfig(nextConfig);

      setOrders(replaced.orders);
      setDailyNotes(replaced.dailyNotes);
      setBonuses(replaced.bonuses);
      setManualHolidays(replaced.manualHolidays);
      setWalletMovements(replaced.walletMovements);
      setReceivedPayments(replaced.receivedPayments);
      setTombstones(replaced.tombstones);
      setTariffConfig(nextConfig);

      if (canPushToCloud() && syncStateRef.current.userUid) {
        const uid = syncStateRef.current.userUid;
        void (async () => {
          await cloudSyncRef.current?.pushTariffConfig(uid, nextConfig);
          await cloudSyncRef.current?.pushOrdersBatch(uid, replaced.orders);
          for (const o of deletedOrders) await cloudSyncRef.current?.pushOrder(uid, o, true);
          for (const n of replaced.dailyNotes)
            await cloudSyncRef.current?.pushDailyNote(uid, n, false);
          for (const n of deletedNotes) await cloudSyncRef.current?.pushDailyNote(uid, n, true);
          for (const b of replaced.bonuses) await cloudSyncRef.current?.pushBonus(uid, b, false);
          for (const b of deletedBonuses) await cloudSyncRef.current?.pushBonus(uid, b, true);
          for (const h of replaced.manualHolidays)
            await cloudSyncRef.current?.pushManualHoliday(uid, h, false);
          for (const h of deletedHolidays)
            await cloudSyncRef.current?.pushManualHoliday(uid, h, true);
          await cloudSyncRef.current?.pushWalletMovementsBatch(uid, replaced.walletMovements);
          for (const w of deletedWalletMovements)
            await cloudSyncRef.current?.pushWalletMovement(uid, w, true);
          await cloudSyncRef.current?.pushReceivedPaymentsBatch(uid, replaced.receivedPayments);
          for (const p of deletedReceivedPayments)
            await cloudSyncRef.current?.pushReceivedPayment(uid, p, true);
        })();
      }

      showSnackbar('Copia de seguridad restaurada');
    },
    [orders, dailyNotes, bonuses, manualHolidays, walletMovements, receivedPayments, showSnackbar]
  );

  // Google Sign-In / Cloud Sync actions
  const signInWithGoogle = useCallback(async () => {
    setSyncState((prev) => ({ ...prev, phase: 'CHECKING', errorMessage: null }));
    try {
      await cloudSyncRef.current?.signInWithGoogle();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.';
      setSyncState((prev) => ({
        ...prev,
        phase: 'DISABLED',
        errorMessage: msg,
      }));
    }
  }, []);

  const signOutGoogle = useCallback(async () => {
    await cloudSyncRef.current?.signOutUser();
    showSnackbar('Sesión cerrada. La app sigue guardando todo localmente.');
  }, [showSnackbar]);

  const syncNow = useCallback(async () => {
    const uid = syncStateRef.current.userUid;
    if (!uid) return;
    await cloudSyncRef.current?.runInitialSync(uid);
  }, []);

  const confirmPendingMerge = useCallback(async () => {
    await cloudSyncRef.current?.confirmPendingMerge();
    showSnackbar('Sincronización completada');
  }, [showSnackbar]);

  const cancelPendingMerge = useCallback(async () => {
    await cloudSyncRef.current?.signOutUser();
    showSnackbar('Sincronización cancelada. Tus datos locales no se modificaron.');
  }, [showSnackbar]);

  const value: AppContextValue = {
    isLoading,
    liveNow,
    liveDate,
    selectedEntryDate,
    setSelectedEntryDate,
    selectedWeekMonday,
    setSelectedWeekMonday,
    resetToToday,

    tariffConfig,
    orders,
    dailyNotes,
    bonuses,
    manualHolidays,
    walletMovements,
    receivedPayments,
    tombstones,
    walletSummary,
    manualHolidaysByDate,
    dailyNotesByDate,

    todaySummary,
    selectedWeekSummary,
    allDaySummaries,
    paymentCycleSummary,
    statsOverview,
    getWeekSummaryForMonday,

    draft,
    updateDraft,
    flushDraft,
    receiptScanState,
    scanReceiptFile,
    retryLastReceiptScan,
    clearReceiptScan,

    completeWizard,
    skipWizard,
    addOrder,
    updateOrder,
    deleteOrder,
    saveDailyNote,
    saveBonus,
    deleteBonus,
    toggleManualHoliday,
    saveTariffConfigChanges,
    updatePaymentPeriodType,

    addWalletIncome,
    withdrawFromWallet,
    markWithdrawalReceived,
    undoWithdrawalReceived,
    adjustWalletBalance,
    updateWalletMovementAmount,
    deleteWalletMovement,

    addReceivedPayment,
    linkPaymentToWallet,
    updateReceivedPayment,
    deleteReceivedPayment,

    markBackupExported,
    restoreFromBackup,

    syncState,
    signInWithGoogle,
    signOutGoogle,
    syncNow,
    confirmPendingMerge,
    cancelPendingMerge,

    snackbarMessage,
    showSnackbar,
    dismissSnackbar,
  };

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>;
}

export function useAppState(): AppContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) throw new Error('useAppState must be used inside AppStateProvider');
  return ctx;
}
