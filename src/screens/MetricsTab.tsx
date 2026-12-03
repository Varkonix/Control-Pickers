import React, { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { DeleteConfirmDialog } from '../components/CommonDialogs';
import {
  AddPaymentToWalletConfirmDialog,
  ReceivedPaymentEditorDialog,
} from '../components/WalletDialogs';
import { buildPaymentCycleSummary, formatClp, formatPercent } from '../domain/calculations';
import {
  addDaysIso,
  formatDateTimeMillisEsCl,
  formatDayWeekdayAndShort,
  formatPaymentCycleRangeLabel,
  formatShortChipDate,
  formatWeekRangeLabel,
  getChileNowParts,
  getPaymentPeriodBounds,
  getPaymentPeriodShortLabel,
  lastCompletedCycleBounds,
  nextCycleBounds,
  previousCycleBounds,
  weekMondayIso,
} from '../domain/chileCalendar';
import { buildLinkedWalletSyncId, getPaymentEffectiveDateIso } from '../domain/walletEngine';
import { useAppState } from '../state/AppStateContext';
import type {
  PaymentComparisonStatus,
  PaymentPeriodType,
  ReceivedPaymentEntity,
} from '../types/models';

export const MetricsTab: React.FC = () => {
  const {
    liveDate,
    tariffConfig,
    orders,
    bonuses,
    walletMovements,
    receivedPayments,
    selectedWeekMonday,
    setSelectedWeekMonday,
    getWeekSummaryForMonday,
    paymentCycleSummary,
    statsOverview,
    updatePaymentPeriodType,
    addReceivedPayment,
    linkPaymentToWallet,
    updateReceivedPayment,
    deleteReceivedPayment,
  } = useAppState();

  const touchStartXRef = useRef<number | null>(null);

  // Received payments navigation & dialogs state
  const [selectedCycleStart, setSelectedCycleStart] = useState<{
    periodType: PaymentPeriodType;
    startIso: string;
  } | null>(null);
  const [paymentEditorModal, setPaymentEditorModal] = useState<{
    open: boolean;
    editing: ReceivedPaymentEntity | null;
  }>({ open: false, editing: null });
  const [pendingLinkPayment, setPendingLinkPayment] =
    useState<ReceivedPaymentEntity | null>(null);
  const [deletingPayment, setDeletingPayment] = useState<{
    payment: ReceivedPaymentEntity;
    isLinked: boolean;
  } | null>(null);

  const currentMonday = weekMondayIso(liveDate);
  const oldestOrderMonday = useMemo(() => {
    if (orders.length === 0) return addDaysIso(currentMonday, -25 * 7);
    let minDate = orders[0].dateIso;
    for (const o of orders) {
      if (o.dateIso < minDate) minDate = o.dateIso;
    }
    const minMon = weekMondayIso(minDate);
    const defaultMin = addDaysIso(currentMonday, -25 * 7);
    return minMon < defaultMin ? minMon : defaultMin;
  }, [orders, currentMonday]);

  const weekSummary = useMemo(
    () => getWeekSummaryForMonday(selectedWeekMonday),
    [getWeekSummaryForMonday, selectedWeekMonday]
  );

  const canGoPrevWeek = selectedWeekMonday > oldestOrderMonday;
  const canGoNextWeek = selectedWeekMonday < currentMonday;

  // Received Payments section computations
  const activePeriodType = tariffConfig.paymentPeriodType;
  const currentCycleBounds = useMemo(
    () => getPaymentPeriodBounds(liveDate, activePeriodType),
    [liveDate, activePeriodType]
  );
  const lastCompletedBounds = useMemo(
    () => lastCompletedCycleBounds(liveDate, activePeriodType),
    [liveDate, activePeriodType]
  );

  const activePaymentStartIso =
    selectedCycleStart?.periodType === activePeriodType
      ? selectedCycleStart.startIso
      : lastCompletedBounds.startIso;

  const activePaymentCycle = useMemo(
    () =>
      buildPaymentCycleSummary({
        referenceDateIso: activePaymentStartIso,
        config: tariffConfig,
        orders,
        bonuses,
      }),
    [activePaymentStartIso, tariffConfig, orders, bonuses]
  );

  const minCycleStartIso = useMemo(() => {
    let minDate = addDaysIso(liveDate, -180);
    for (const o of orders) {
      if (o.dateIso < minDate) minDate = o.dateIso;
    }
    for (const b of bonuses) {
      if (b.targetKey < minDate) minDate = b.targetKey;
    }
    for (const p of receivedPayments) {
      const eff = getPaymentEffectiveDateIso(p, (ms) => getChileNowParts(ms).dateIso);
      if (eff < minDate) minDate = eff;
    }
    return getPaymentPeriodBounds(minDate, activePeriodType).startIso;
  }, [liveDate, orders, bonuses, receivedPayments, activePeriodType]);

  const canGoPrevPaymentCycle = activePaymentCycle.startIso > minCycleStartIso;
  const canGoNextPaymentCycle = activePaymentCycle.startIso < currentCycleBounds.startIso;

  const paymentRangeLabel = useMemo(
    () => formatPaymentCycleRangeLabel(activePaymentCycle.startIso, activePaymentCycle.endIso),
    [activePaymentCycle.startIso, activePaymentCycle.endIso]
  );

  const paymentPeriodStatusLabel =
    activePaymentCycle.startIso === currentCycleBounds.startIso
      ? 'Periodo en curso'
      : activePaymentCycle.startIso === lastCompletedBounds.startIso
        ? 'Último periodo terminado'
        : 'Periodo terminado';

  const paymentsInPeriod = useMemo(() => {
    return receivedPayments
      .filter((p) => {
        const eff = getPaymentEffectiveDateIso(p, (ms) => getChileNowParts(ms).dateIso);
        return eff >= activePaymentCycle.startIso && eff <= activePaymentCycle.endIso;
      })
      .sort((a, b) => b.timestampMillis - a.timestampMillis || b.id - a.id);
  }, [receivedPayments, activePaymentCycle.startIso, activePaymentCycle.endIso]);

  const receivedTotalClp = useMemo(
    () => paymentsInPeriod.reduce((acc, p) => acc + p.amountClp, 0),
    [paymentsInPeriod]
  );

  const expectedNetClp = activePaymentCycle.netClp;
  const hasCycleOrders = activePaymentCycle.orderCount > 0;
  const comparisonStatus: PaymentComparisonStatus = !hasCycleOrders
    ? 'NO_ORDERS'
    : receivedTotalClp < expectedNetClp
      ? 'INCOMPLETE'
      : receivedTotalClp === expectedNetClp
        ? 'COMPLETE'
        : 'OVERPAID';

  const isPaymentLinked = (paymentSyncId: string): boolean => {
    const expectedSyncId = buildLinkedWalletSyncId(paymentSyncId);
    return walletMovements.some(
      (m) => m.linkedPaymentSyncId === paymentSyncId || m.syncId === expectedSyncId
    );
  };

  const bonusLabel =
    paymentCycleSummary.grossBonusesClp > 0 && paymentCycleSummary.directNetBonusesClp > 0
      ? 'Bonos (bruto + neto)'
      : paymentCycleSummary.grossBonusesClp > 0
        ? 'Bonos (afectos a retención)'
        : 'Bonos (neto directo)';

  const maxWeekdayAvg = useMemo(() => {
    let m = 0;
    for (const stat of statsOverview.weekdayAverages) {
      if (stat.avgNetClp !== null && stat.avgNetClp > m) m = stat.avgNetClp;
    }
    return m;
  }, [statsOverview]);

  const hasAnyWeekdayOrders = statsOverview.weekdayAverages.some((w) => w.workedDays > 0);
  const hasAnyShiftOrders = statsOverview.shiftAverages.some((s) => s.orderCount > 0);

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartXRef.current === null) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartXRef.current;
    const diff = endX - touchStartXRef.current;
    touchStartXRef.current = null;
    if (diff > 55 && canGoPrevWeek) {
      setSelectedWeekMonday(addDaysIso(selectedWeekMonday, -7));
    } else if (diff < -55 && canGoNextWeek) {
      setSelectedWeekMonday(addDaysIso(selectedWeekMonday, 7));
    }
  };

  return (
    <div className="space-y-3">
      {/* Block 1: RESUMEN DE PAGO */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
            RESUMEN DE PAGO
          </span>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#E6EEF6] text-[#102A43] border border-[#D9E2EC]">
            {getPaymentPeriodShortLabel(paymentCycleSummary.periodType)}
          </span>
        </div>

        <div className="text-[13.5px] font-semibold text-[#102A43]">
          {paymentCycleSummary.subtitle}
        </div>

        {/* Highlighted green box */}
        <div className="rounded-[14px] bg-[#ECFDF5] border border-[#059669]/25 p-3.5 flex items-center justify-between gap-3">
          <div>
            <div className="text-[13px] font-bold text-[#059669]">Neto a recibir</div>
            <div className="text-[12px] text-[#486581] tabular-nums mt-0.5">
              {paymentCycleSummary.orderCount}{' '}
              {paymentCycleSummary.orderCount === 1 ? 'pedido' : 'pedidos'} ·{' '}
              {paymentCycleSummary.totalSkus} SKUs · {paymentCycleSummary.workedDaysCount}{' '}
              {paymentCycleSummary.workedDaysCount === 1 ? 'día' : 'días'} trab.
            </div>
          </div>
          <div className="font-display font-bold text-[28px] leading-[32px] text-[#059669] tabular-nums">
            {formatClp(paymentCycleSummary.netClp)}
          </div>
        </div>

        {/* Breakdown rows */}
        <div className="space-y-1.5 text-[13.5px] tabular-nums">
          <div className="flex justify-between text-[#486581]">
            <span>Pedidos (bruto)</span>
            <span className="font-semibold text-[#102A43]">
              {formatClp(paymentCycleSummary.ordersGrossClp)}
            </span>
          </div>

          {paymentCycleSummary.totalBonusesClp > 0 && (
            <div className="flex justify-between text-[#D97706]">
              <span>{bonusLabel}</span>
              <span className="font-bold">
                +{formatClp(paymentCycleSummary.totalBonusesClp)}
              </span>
            </div>
          )}

          <div className="flex justify-between text-[#486581]">
            <span>Total bruto del ciclo</span>
            <span className="font-semibold text-[#102A43]">
              {formatClp(paymentCycleSummary.grossClp)}
            </span>
          </div>

          <div className="flex justify-between text-[#486581]">
            <span>
              Retención ({formatPercent(paymentCycleSummary.retentionPercentUsed)})
            </span>
            <span className="font-semibold text-[#DC2626]">
              -{formatClp(paymentCycleSummary.retentionClp)}
            </span>
          </div>
        </div>

        {paymentCycleSummary.workedDaysCount > 0 && (
          <div className="pt-2.5 border-t border-[#D9E2EC] text-[12px] text-[#627D98] tabular-nums">
            Promedio ciclo: {formatClp(paymentCycleSummary.avgNetPerWorkedDayClp)} neto/día ·{' '}
            {formatClp(paymentCycleSummary.avgNetPerOrderClp)} neto/pedido
          </div>
        )}
      </section>

      {/* Block 1B: Pagos recibidos */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-[16px] font-semibold text-[#102A43]">Pagos recibidos</h2>
          <button
            type="button"
            onClick={() => setPaymentEditorModal({ open: true, editing: null })}
            className="h-11 px-3.5 rounded-[12px] bg-[#102A43] text-white text-[13px] font-bold inline-flex items-center gap-1.5 hover:bg-[#1B3B5A] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Registrar pago
          </button>
        </div>

        {/* Period type selector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {(
            [
              'WEEKLY_MONDAY',
              'BIWEEKLY_1_15_16_END',
              'MONTHLY_1',
            ] as PaymentPeriodType[]
          ).map((opt) => {
            const selected = activePeriodType === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => {
                  setSelectedCycleStart(null);
                  void updatePaymentPeriodType(opt);
                }}
                className={`min-h-[44px] px-2.5 py-2 rounded-[12px] text-[12px] font-semibold text-center transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                    : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC] hover:bg-[#E4EBF2]'
                }`}
              >
                {getPaymentPeriodShortLabel(opt)}
              </button>
            );
          })}
        </div>

        {/* Cycle navigator */}
        <div className="flex items-center justify-between gap-2 rounded-[14px] bg-[#F0F4F8] border border-[#D9E2EC] px-1.5 py-1.5">
          <button
            type="button"
            aria-label="Periodo anterior"
            disabled={!canGoPrevPaymentCycle}
            onClick={() => {
              const prev = previousCycleBounds(activePaymentCycle.startIso, activePeriodType);
              setSelectedCycleStart({ periodType: activePeriodType, startIso: prev.startIso });
            }}
            className="w-11 h-11 rounded-full hover:bg-white disabled:opacity-35 flex items-center justify-center text-[#102A43] cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="text-center min-w-0">
            <div className="text-[14.5px] font-bold text-[#102A43] tabular-nums truncate">
              {paymentRangeLabel}
            </div>
            <div className="text-[11.5px] font-medium text-[#627D98]">
              {paymentPeriodStatusLabel}
            </div>
          </div>

          <button
            type="button"
            aria-label="Periodo siguiente"
            disabled={!canGoNextPaymentCycle}
            onClick={() => {
              const next = nextCycleBounds(activePaymentCycle.endIso, activePeriodType);
              setSelectedCycleStart({ periodType: activePeriodType, startIso: next.startIso });
            }}
            className="w-11 h-11 rounded-full hover:bg-white disabled:opacity-35 flex items-center justify-center text-[#102A43] cursor-pointer shrink-0"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Comparison totals */}
        <div className="grid grid-cols-2 gap-2.5 tabular-nums">
          <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3">
            <div className="text-[11.5px] font-semibold text-[#627D98]">Recibido</div>
            <div className="font-display font-bold text-[19px] text-[#102A43] mt-0.5">
              {formatClp(receivedTotalClp)}
            </div>
          </div>

          <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3">
            <div className="text-[11.5px] font-semibold text-[#627D98]">Neto estimado</div>
            {hasCycleOrders ? (
              <div className="font-display font-bold text-[19px] text-[#102A43] mt-0.5">
                {formatClp(expectedNetClp)}
              </div>
            ) : (
              <>
                <div className="font-display font-bold text-[16px] text-[#627D98] mt-0.5">
                  Sin pedidos
                </div>
                <div className="text-[11px] text-[#627D98]">
                  No hay cálculo de pedidos
                </div>
              </>
            )}
          </div>
        </div>

        {/* Comparison banner */}
        {comparisonStatus === 'NO_ORDERS' && (
          <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] px-3.5 py-2.5 text-[12.5px] text-[#486581]">
            {activePaymentCycle.totalBonusesClp > 0
              ? `Este periodo no tiene pedidos registrados, por lo que no hay un neto estimado para comparar. (Solo hay bonos registrados: ${formatClp(activePaymentCycle.totalBonusesClp)}).`
              : 'Este periodo no tiene pedidos registrados, por lo que no hay un neto estimado para comparar.'}
          </div>
        )}

        {comparisonStatus === 'INCOMPLETE' && (
          <div className="rounded-[12px] bg-[#FEF3C7] border border-[#F59E0B]/40 px-3.5 py-2.5 text-[12.5px] font-medium text-[#92400E] tabular-nums">
            Incompleto · Faltan {formatClp(expectedNetClp - receivedTotalClp)} para completar el neto estimado.
          </div>
        )}

        {comparisonStatus === 'COMPLETE' && (
          <div className="rounded-[12px] bg-[#ECFDF5] border border-[#059669]/30 px-3.5 py-2.5 text-[12.5px] font-medium text-[#059669] tabular-nums">
            Pago completo · Coincide con el neto estimado ({formatClp(expectedNetClp)}).
          </div>
        )}

        {comparisonStatus === 'OVERPAID' && (
          <div className="rounded-[12px] bg-[#E6EEF6] border border-[#102A43]/25 px-3.5 py-2.5 text-[12.5px] font-medium text-[#102A43] tabular-nums">
            Más de lo esperado · Recibiste {formatClp(receivedTotalClp - expectedNetClp)} sobre el neto estimado.
          </div>
        )}

        {/* Payments list in period */}
        {paymentsInPeriod.length === 0 ? (
          <p className="text-[12.5px] text-[#627D98] pt-1">
            {receivedPayments.length === 0
              ? 'Aún no has registrado pagos recibidos en este periodo.'
              : `Sin pagos registrados en este periodo (tienes ${receivedPayments.length} en otros periodos; usa las flechas para revisarlos).`}
          </p>
        ) : (
          <div className="divide-y divide-[#D9E2EC]">
            {paymentsInPeriod.map((p) => {
              const linked = isPaymentLinked(p.syncId);
              return (
                <div
                  key={p.syncId}
                  className="py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-display font-bold text-[15px] text-[#102A43] tabular-nums">
                        {formatClp(p.amountClp)}
                      </span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-[8px] text-[11px] font-semibold ${
                          linked
                            ? 'bg-[#ECFDF5] text-[#059669] border border-[#059669]/25'
                            : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
                        }`}
                      >
                        {linked ? 'En Billetera' : 'Solo registro'}
                      </span>
                    </div>
                    <div className="text-[12px] text-[#627D98] tabular-nums">
                      {formatDateTimeMillisEsCl(p.timestampMillis)}
                    </div>
                    {p.note && (
                      <div className="text-[12px] text-[#486581] truncate">{p.note}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0 -mr-1.5">
                    <button
                      type="button"
                      aria-label="Editar pago recibido"
                      onClick={() => setPaymentEditorModal({ open: true, editing: p })}
                      className="w-11 h-11 rounded-full hover:bg-[#F0F4F8] flex items-center justify-center text-[#486581] cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Eliminar pago recibido"
                      onClick={() => setDeletingPayment({ payment: p, isLinked: linked })}
                      className="w-11 h-11 rounded-full hover:bg-[#FEE2E2] flex items-center justify-center text-[#DC2626] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Block 2: Swipeable Weekly Navigator */}
      <section
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Semana anterior"
            disabled={!canGoPrevWeek}
            onClick={() => setSelectedWeekMonday(addDaysIso(selectedWeekMonday, -7))}
            className="w-11 h-11 rounded-full hover:bg-[#F0F4F8] disabled:opacity-35 flex items-center justify-center text-[#102A43] cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <div className="text-center">
            <div className="text-[15px] font-bold text-[#102A43] tabular-nums">
              {formatWeekRangeLabel(selectedWeekMonday)}
            </div>
            <div className="text-[11.5px] text-[#627D98]">
              Desliza para cambiar de semana
            </div>
          </div>

          <button
            type="button"
            aria-label="Semana siguiente"
            disabled={!canGoNextWeek}
            onClick={() => setSelectedWeekMonday(addDaysIso(selectedWeekMonday, 7))}
            className="w-11 h-11 rounded-full hover:bg-[#F0F4F8] disabled:opacity-35 flex items-center justify-center text-[#102A43] cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-[14px] bg-[#F0F4F8] border border-[#D9E2EC] p-3.5 space-y-1 tabular-nums">
          <div className="text-[12px] font-semibold text-[#486581]">
            Neto a recibir (semana)
          </div>
          <div className="font-display font-bold text-[26px] leading-[32px] text-[#059669]">
            {formatClp(weekSummary.totalNetClp)}
          </div>
          <div className="text-[12px] text-[#486581]">
            Bruto {formatClp(weekSummary.totalGrossClp)} · Ret. (
            {formatPercent(weekSummary.retentionPercentUsed)}) -
            {formatClp(weekSummary.retentionClp)}
          </div>
          {weekSummary.totalBonusesClp > 0 && (
            <div className="text-[12px] font-semibold text-[#D97706]">
              Incluye bonos: +{formatClp(weekSummary.totalBonusesClp)}
            </div>
          )}
          <div className="text-[12px] text-[#627D98]">
            7 días del período · Promedio {formatClp(weekSummary.avgNetPerWorkedDayClp)} por día trabajado
          </div>
        </div>

        <div>
          <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98] mb-2">
            DESGLOSE DÍA POR DÍA (LUNES A DOMINGO)
          </div>
          <div className="divide-y divide-[#D9E2EC]">
            {weekSummary.days.map((day) => {
              const hasActivity = day.orderCount > 0 || day.totalBonusesClp > 0;
              return (
                <div
                  key={day.dateIso}
                  className="py-2.5 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-[#102A43]">
                      {formatDayWeekdayAndShort(day.dateIso)}
                    </div>
                    <div className="text-[12px] text-[#627D98] tabular-nums">
                      {day.orderCount > 0
                        ? `${day.orderCount} ${day.orderCount === 1 ? 'pedido' : 'pedidos'} · ${day.totalSkus} SKUs`
                        : day.totalBonusesClp > 0
                          ? 'Solo bonos adicionales'
                          : 'Sin pedidos'}
                    </div>
                  </div>

                  <div
                    className={`font-display font-bold text-[15px] tabular-nums ${
                      hasActivity ? 'text-[#059669]' : 'text-[#94A3B8]'
                    }`}
                  >
                    {formatClp(day.totalNetClp)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Block 3: Rendimiento Promedio */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3.5">
        <div>
          <h2 className="text-[16px] font-semibold text-[#102A43]">Rendimiento Promedio</h2>
          <p className="text-[12.5px] text-[#627D98]">
            Líquido promedio por jornada trabajada según tu historial completo.
          </p>
        </div>

        {/* By weekday */}
        <div className="space-y-2">
          <div className="text-[13px] font-semibold text-[#486581]">
            Por día de la semana
          </div>

          {!hasAnyWeekdayOrders ? (
            <div className="rounded-[12px] bg-[#E4EBF2]/70 p-3 text-[12.5px] text-[#627D98]">
              Aún sin datos suficientes
            </div>
          ) : (
            <div className="space-y-2 tabular-nums">
              {statsOverview.weekdayAverages.map((stat) => {
                const ratio =
                  stat.avgNetClp !== null && maxWeekdayAvg > 0
                    ? Math.max(4, Math.round((stat.avgNetClp / maxWeekdayAvg) * 100))
                    : 0;
                return (
                  <div
                    key={stat.dayOfWeekIso}
                    className="grid grid-cols-[36px_1fr_84px] items-center gap-2.5 text-[12.5px]"
                  >
                    <span className="font-semibold text-[#486581]">{stat.shortLabel}</span>
                    <div className="h-2.5 rounded-full bg-[#E4EBF2] overflow-hidden">
                      {ratio > 0 && (
                        <div
                          className="h-full rounded-full bg-[#102A43]"
                          style={{ width: `${ratio}%` }}
                        />
                      )}
                    </div>
                    <span className="text-right font-bold text-[#102A43]">
                      {stat.avgNetClp !== null ? formatClp(stat.avgNetClp) : '—'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="border-t border-[#D9E2EC]" />

        {/* By shift */}
        <div className="space-y-2">
          <div className="text-[13px] font-semibold text-[#486581]">Por turno</div>

          {!hasAnyShiftOrders ? (
            <div className="rounded-[12px] bg-[#E4EBF2]/70 p-3 text-[12.5px] text-[#627D98]">
              Aún sin datos suficientes (marca AM, PM o FULL al registrar pedidos)
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-2.5 tabular-nums">
              {statsOverview.shiftAverages.map((stat) => (
                <div
                  key={stat.shift}
                  className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3 text-center"
                >
                  <div className="text-[11px] font-bold text-[#D97706]">{stat.shift}</div>
                  <div className="font-display font-bold text-[15px] text-[#102A43] mt-1">
                    {stat.avgNetPerDayClp !== null ? formatClp(stat.avgNetPerDayClp) : '—'}
                  </div>
                  <div className="text-[11.5px] text-[#627D98] mt-0.5">
                    {stat.orderCount} ped.
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Block 4: Marcas Personales */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-2.5">
        <h2 className="text-[16px] font-bold text-[#D97706]">Marcas Personales</h2>

        <div className="divide-y divide-[#D9E2EC] text-[13.5px] tabular-nums">
          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-[#486581]">Mejor día</span>
            <strong className="text-[#102A43] text-right">
              {statsOverview.bestDayRecord
                ? `${formatClp(statsOverview.bestDayRecord.netClp)} · ${formatShortChipDate(statsOverview.bestDayRecord.dateIso)}`
                : 'Sin registros aún'}
            </strong>
          </div>

          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-[#486581]">Más pedidos en un día</span>
            <strong className="text-[#102A43] text-right">
              {statsOverview.mostOrdersDayRecord
                ? `${statsOverview.mostOrdersDayRecord.orderCount} · ${formatShortChipDate(statsOverview.mostOrdersDayRecord.dateIso)}`
                : 'Sin registros aún'}
            </strong>
          </div>

          <div className="py-2.5 flex items-center justify-between gap-2">
            <span className="text-[#486581]">Pedido con más SKUs</span>
            <strong className="text-[#102A43] text-right">
              {statsOverview.highestSkuOrderRecord
                ? `${statsOverview.highestSkuOrderRecord.skuCount} SKUs · ${formatShortChipDate(statsOverview.highestSkuOrderRecord.dateIso)}${
                    statsOverview.highestSkuOrderRecord.orderCode
                      ? ` · Orden ${statsOverview.highestSkuOrderRecord.orderCode}`
                      : ''
                  }`
                : 'Sin registros aún'}
            </strong>
          </div>
        </div>
      </section>

      {/* Received Payments Dialogs */}
      {paymentEditorModal.open && (
        <ReceivedPaymentEditorDialog
          editingPayment={paymentEditorModal.editing}
          isLinkedToWallet={
            paymentEditorModal.editing
              ? isPaymentLinked(paymentEditorModal.editing.syncId)
              : false
          }
          rangeLabel={paymentRangeLabel}
          periodStatusLabel={paymentPeriodStatusLabel}
          defaultDateIso={activePaymentCycle.endIso}
          liveDateIso={liveDate}
          onClose={() => setPaymentEditorModal({ open: false, editing: null })}
          onSave={async (data) => {
            if (paymentEditorModal.editing) {
              return updateReceivedPayment({
                payment: paymentEditorModal.editing,
                ...data,
              });
            }
            const created = await addReceivedPayment(data);
            if (created) {
              setPendingLinkPayment(created);
              return true;
            }
            return false;
          }}
        />
      )}

      {pendingLinkPayment && (
        <AddPaymentToWalletConfirmDialog
          payment={pendingLinkPayment}
          onNo={() => setPendingLinkPayment(null)}
          onYes={async () => {
            await linkPaymentToWallet(pendingLinkPayment);
          }}
        />
      )}

      {deletingPayment && (
        <DeleteConfirmDialog
          title="Eliminar pago recibido"
          message={
            deletingPayment.isLinked
              ? `Se eliminará este pago de ${formatClp(deletingPayment.payment.amountClp)} y también se quitará su ingreso vinculado en la Billetera para mantener el saldo correcto.`
              : `Se eliminará este pago recibido de ${formatClp(deletingPayment.payment.amountClp)}.`
          }
          onClose={() => setDeletingPayment(null)}
          onConfirm={() => deleteReceivedPayment(deletingPayment.payment)}
        />
      )}
    </div>
  );
};
