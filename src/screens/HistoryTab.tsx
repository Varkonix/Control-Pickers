import React, { useMemo, useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Plus,
  Search,
  Tag,
  X,
} from 'lucide-react';
import {
  AddOrderForDateDialog,
  BonusEditorDialog,
  ChileDatePickerModal,
  DailyNoteDialog,
  DeleteConfirmDialog,
  EditOrderDialog,
} from '../components/CommonDialogs';
import { OrderItemCard } from '../components/OrderItemCard';
import { buildDaySummary, formatClp, formatPercent } from '../domain/calculations';
import {
  addDaysIso,
  formatDayFullDate,
  formatWeekRangeLabel,
  weekMondayIso,
} from '../domain/chileCalendar';
import { useAppState } from '../state/AppStateContext';
import type { OrderEntity } from '../types/models';

export const HistoryTab: React.FC = () => {
  const {
    liveDate,
    selectedWeekMonday,
    setSelectedWeekMonday,
    selectedWeekSummary,
    allDaySummaries,
    manualHolidaysByDate,
    tariffConfig,
    addOrder,
    updateOrder,
    deleteOrder,
    saveDailyNote,
    saveBonus,
    showSnackbar,
  } = useAppState();

  const [orderSearch, setOrderSearch] = useState('');
  const [noteSearch, setNoteSearch] = useState('');
  const [expandedDateIso, setExpandedDateIso] = useState<string | null>(null);

  const [showWeekPicker, setShowWeekPicker] = useState(false);
  const [showPastDatePicker, setShowPastDatePicker] = useState(false);
  const [addOrderDateIso, setAddOrderDateIso] = useState<string | null>(null);
  const [noteDialogDateIso, setNoteDialogDateIso] = useState<{
    dateIso: string;
    initialNote: string;
  } | null>(null);
  const [bonusDialogDateIso, setBonusDialogDateIso] = useState<string | null>(null);

  const [editingOrder, setEditingOrder] = useState<OrderEntity | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<OrderEntity | null>(null);

  const currentWeekMonday = weekMondayIso(liveDate);
  const canGoNextWeek = selectedWeekMonday < currentWeekMonday;

  const hasFilters = Boolean(orderSearch.trim() || noteSearch.trim());

  const filteredDaySummaries = useMemo(() => {
    const qOrder = orderSearch.trim().toLowerCase();
    const qNote = noteSearch.trim().toLowerCase();
    if (!qOrder && !qNote) return allDaySummaries;

    return allDaySummaries
      .map((day) => {
        const dayNoteMatches =
          qNote && day.dailyNote?.note.toLowerCase().includes(qNote);

        const matchingOrders = day.orders.filter((o) => {
          const orderOk = !qOrder || o.orderCode.toLowerCase().includes(qOrder);
          const noteOk =
            !qNote ||
            o.note.toLowerCase().includes(qNote) ||
            Boolean(dayNoteMatches);
          return orderOk && noteOk;
        });

        const includeDayWithoutOrders =
          !qOrder && Boolean(dayNoteMatches);

        if (matchingOrders.length === 0 && !includeDayWithoutOrders) {
          return null;
        }

        return buildDaySummary({
          dateIso: day.dateIso,
          orders: matchingOrders,
          dayBonuses: day.dayBonuses,
          dailyNote: day.dailyNote,
          manualHolidays: manualHolidaysByDate,
          fallbackRetentionPercent: tariffConfig.retentionPercent,
        });
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);
  }, [
    allDaySummaries,
    orderSearch,
    noteSearch,
    manualHolidaysByDate,
    tariffConfig.retentionPercent,
  ]);

  return (
    <div className="space-y-3">
      {/* Block 1: Two instant search bars */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-[#627D98] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={orderSearch}
            onChange={(e) => setOrderSearch(e.target.value)}
            placeholder="🔍 Buscar por SG o N° de orden"
            className="w-full h-11 pl-10 pr-11 rounded-[14px] bg-white border border-[#D9E2EC] text-[16px] text-[#102A43] placeholder:text-[#627D98] focus:outline-none focus:border-[#102A43]"
          />
          {orderSearch && (
            <button
              type="button"
              aria-label="Limpiar búsqueda de orden"
              onClick={() => setOrderSearch('')}
              className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] hover:text-[#102A43] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="relative">
          <input
            type="text"
            value={noteSearch}
            onChange={(e) => setNoteSearch(e.target.value)}
            placeholder="📝 Buscar por nota"
            className="w-full h-11 pl-3.5 pr-11 rounded-[14px] bg-white border border-[#D9E2EC] text-[16px] text-[#102A43] placeholder:text-[#627D98] focus:outline-none focus:border-[#102A43]"
          />
          {noteSearch && (
            <button
              type="button"
              aria-label="Limpiar búsqueda de nota"
              onClick={() => setNoteSearch('')}
              className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] hover:text-[#102A43] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Block 2: Dark card "PERÍODO EN CURSO" */}
      <section
        className="rounded-[18px] p-[18px] text-white shadow-md space-y-3.5"
        style={{
          background: 'linear-gradient(135deg, #0B1F33 0%, #102A43 55%, #1B3B5A 100%)',
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#CBD5E1]">
            PERÍODO EN CURSO
          </span>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white/10 text-[#FCD34D] border border-[#FCD34D]/40">
            Corte Lunes–Domingo
          </span>
        </div>

        {/* Week navigator */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowWeekPicker(true)}
            className="flex-1 h-11 px-3 rounded-[10px] bg-white/10 hover:bg-white/15 flex items-center justify-between text-[13px] font-semibold text-white cursor-pointer"
          >
            <span>📅 {formatWeekRangeLabel(selectedWeekMonday)}</span>
            <ChevronRight className="w-4 h-4 opacity-80" />
          </button>

          <button
            type="button"
            aria-label="Semana anterior"
            onClick={() => setSelectedWeekMonday(addDaysIso(selectedWeekMonday, -7))}
            className="w-11 h-11 rounded-[10px] bg-white/10 hover:bg-white/15 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <button
            type="button"
            aria-label="Semana siguiente"
            disabled={!canGoNextWeek}
            onClick={() => setSelectedWeekMonday(addDaysIso(selectedWeekMonday, 7))}
            className="w-11 h-11 rounded-[10px] bg-white/10 hover:bg-white/15 disabled:opacity-35 flex items-center justify-center text-white cursor-pointer shrink-0"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {/* Amounts */}
        <div className="tabular-nums">
          <div className="text-[10.5px] font-bold tracking-[0.6px] uppercase text-[#94A3B8]">
            LÍQUIDO ACUMULADO
          </div>
          <div className="font-display font-bold text-[34px] leading-[40px] text-white mt-0.5">
            {formatClp(selectedWeekSummary.totalNetClp)}
          </div>
          <div className="text-[12.5px] text-[#CBD5E1] mt-1">
            Bruto {formatClp(selectedWeekSummary.totalGrossClp)} · Ret. (
            {formatPercent(selectedWeekSummary.retentionPercentUsed)}) -
            {formatClp(selectedWeekSummary.retentionClp)}
            {selectedWeekSummary.totalBonusesClp > 0
              ? ` · Bonos ${formatClp(selectedWeekSummary.totalBonusesClp)}`
              : ''}
          </div>
        </div>

        {/* Weekly progress bar */}
        <div className="space-y-1.5 pt-1 tabular-nums">
          <div className="text-[12px] text-[#E2E8F0]">
            7 días · Promedio {formatClp(selectedWeekSummary.avgNetPerWorkedDayClp)} líquido por día trabajado
          </div>
          <div className="w-full h-2 rounded-full bg-white/15 overflow-hidden">
            <div
              className="h-full bg-[#FCD34D] rounded-full transition-all duration-300"
              style={{
                width: `${(selectedWeekSummary.progressDaysElapsed / 7) * 100}%`,
              }}
            />
          </div>
          <div className="flex items-center justify-between text-[11.5px] text-[#CBD5E1]">
            <span>Día {selectedWeekSummary.progressDaysElapsed} de 7</span>
            <span>
              {selectedWeekSummary.orderCount} pedidos ·{' '}
              {selectedWeekSummary.workedDaysCount} días trab.
            </span>
          </div>
        </div>
      </section>

      {/* Block 3: Registered days header + Add in past date */}
      <div className="flex items-center justify-between gap-2 pt-1 px-1">
        <span className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
          DÍAS REGISTRADOS
        </span>
        <button
          type="button"
          onClick={() => setShowPastDatePicker(true)}
          className="inline-flex items-center gap-1.5 text-[12.5px] font-bold text-[#102A43] hover:text-[#1B3B5A] cursor-pointer min-h-[44px] px-2 -mr-2"
        >
          <Calendar className="w-4 h-4" />
          <span>Agregar en fecha anterior</span>
        </button>
      </div>

      {/* Block 4: Registered day cards */}
      {filteredDaySummaries.length === 0 ? (
        <div className="bg-white border border-[#D9E2EC] rounded-[18px] p-6 text-center text-[13.5px] text-[#627D98]">
          {hasFilters
            ? 'Sin coincidencias para tu búsqueda.'
            : 'Aún no hay jornadas registradas.'}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredDaySummaries.map((day) => {
            const isExpanded = expandedDateIso === day.dateIso;
            return (
              <div
                key={day.dateIso}
                className="bg-white border border-[#D9E2EC] rounded-[18px] shadow-[0_1px_2px_rgba(16,42,67,0.04)] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedDateIso((curr) =>
                      curr === day.dateIso ? null : day.dateIso
                    )
                  }
                  className="w-full text-left px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-[#F0F4F8]/40 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[14.5px] font-bold text-[#102A43]">
                        {formatDayFullDate(day.dateIso)}
                      </span>
                      {day.holidayName && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/40">
                          {day.holidayName}
                        </span>
                      )}
                    </div>

                    <p className="text-[12.5px] text-[#486581] tabular-nums">
                      {day.orderCount > 0
                        ? `${day.orderCount} ${day.orderCount === 1 ? 'pedido' : 'pedidos'} · ${day.totalSkus} SKUs · Prom: ${formatClp(day.avgNetPerOrderClp)} líq.`
                        : day.totalBonusesClp > 0
                          ? `Solo bonos adicionales (${formatClp(day.totalBonusesClp)})`
                          : 'Sin pedidos registrados'}
                    </p>

                    {day.totalGrossClp > 0 && (
                      <p className="text-[12px] text-[#627D98] tabular-nums">
                        Bruto {formatClp(day.totalGrossClp)} · Ret. -
                        {formatClp(day.retentionClp)}
                        {day.totalBonusesClp > 0
                          ? ` · Bonos +${formatClp(day.totalBonusesClp)}`
                          : ''}
                      </p>
                    )}

                    {day.dailyNote?.note && (
                      <p className="text-[12px] text-[#486581] truncate">
                        📝 {day.dailyNote.note}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div className="text-right tabular-nums">
                      <div className="font-display font-bold text-[16px] text-[#059669]">
                        {formatClp(day.totalNetClp)}
                      </div>
                      <div className="text-[11px] font-medium text-[#627D98]">Líquido</div>
                    </div>
                    {isExpanded ? (
                      <ChevronUp className="w-5 h-5 text-[#486581]" />
                    ) : (
                      <ChevronDown className="w-5 h-5 text-[#486581]" />
                    )}
                  </div>
                </button>

                {isExpanded && (
                  <div className="border-t border-[#D9E2EC] px-4 py-3.5 bg-[#F0F4F8]/45 space-y-3">
                    {/* 3 Day action buttons */}
                    <div className="grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setAddOrderDateIso(day.dateIso)}
                        className="h-11 rounded-[10px] bg-white border border-[#D9E2EC] text-[#102A43] hover:bg-[#E6EEF6] text-[12.5px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Pedido
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setNoteDialogDateIso({
                            dateIso: day.dateIso,
                            initialNote: day.dailyNote?.note ?? '',
                          })
                        }
                        className="h-11 rounded-[10px] bg-white border border-[#D9E2EC] text-[#102A43] hover:bg-[#E6EEF6] text-[12.5px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        📝 Obs. día
                      </button>
                      <button
                        type="button"
                        onClick={() => setBonusDialogDateIso(day.dateIso)}
                        className="h-11 rounded-[10px] bg-white border border-[#D9E2EC] text-[#102A43] hover:bg-[#E6EEF6] text-[12.5px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Tag className="w-3.5 h-3.5 text-[#D97706]" />
                        + Bono
                      </button>
                    </div>

                    {/* Day bonus chips (read-only in History) */}
                    {day.dayBonuses.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {day.dayBonuses.map((b) => (
                          <div
                            key={b.syncId}
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#FEF3C7] border border-[#F59E0B]/40 text-[12.5px] font-semibold text-[#102A43] tabular-nums"
                          >
                            <span>Bono: {b.title}</span>
                            <span className="font-bold text-[#B45309]">
                              +{formatClp(b.amountClp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Orders */}
                    {day.orders.length > 0 && (
                      <div className="space-y-2">
                        {day.orders.map((order, idx) => (
                          <OrderItemCard
                            key={order.syncId}
                            order={order}
                            indexNumber={idx + 1}
                            onEdit={(o) => setEditingOrder(o)}
                            onDelete={(o) => setDeletingOrder(o)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modals */}
      {showWeekPicker && (
        <ChileDatePickerModal
          initialDateIso={selectedWeekMonday}
          onClose={() => setShowWeekPicker(false)}
          onSelectDate={(dateIso) => setSelectedWeekMonday(weekMondayIso(dateIso))}
        />
      )}

      {showPastDatePicker && (
        <ChileDatePickerModal
          initialDateIso={liveDate}
          onClose={() => setShowPastDatePicker(false)}
          onSelectDate={(dateIso) => setAddOrderDateIso(dateIso)}
        />
      )}

      {addOrderDateIso && (
        <AddOrderForDateDialog
          dateIso={addOrderDateIso}
          onClose={() => setAddOrderDateIso(null)}
          onAdd={async (data) => {
            const created = await addOrder({
              dateIso: addOrderDateIso,
              ...data,
            });
            setExpandedDateIso(addOrderDateIso);
            showSnackbar(`Pedido agregado (${formatClp(created.estimatedNetClp)} neto est.)`);
          }}
        />
      )}

      {noteDialogDateIso && (
        <DailyNoteDialog
          dateIso={noteDialogDateIso.dateIso}
          initialNote={noteDialogDateIso.initialNote}
          onClose={() => setNoteDialogDateIso(null)}
          onSave={(txt) => saveDailyNote(noteDialogDateIso.dateIso, txt)}
        />
      )}

      {bonusDialogDateIso && (
        <BonusEditorDialog
          editingBonus={null}
          initialScopeType="DAY"
          retentionPercent={tariffConfig.retentionPercent}
          onClose={() => setBonusDialogDateIso(null)}
          onSave={(data) =>
            saveBonus({
              editingBonus: null,
              targetDateIso: bonusDialogDateIso,
              ...data,
            })
          }
        />
      )}

      {editingOrder && (
        <EditOrderDialog
          order={editingOrder}
          onClose={() => setEditingOrder(null)}
          onSave={(data) => updateOrder({ order: editingOrder, ...data })}
        />
      )}

      {deletingOrder && (
        <DeleteConfirmDialog
          title="Eliminar pedido"
          message={`¿Eliminar este pedido de ${deletingOrder.skuCount} SKUs?`}
          onClose={() => setDeletingOrder(null)}
          onConfirm={() => deleteOrder(deletingOrder)}
        />
      )}
    </div>
  );
};
