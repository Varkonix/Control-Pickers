import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Camera,
  ChevronDown,
  ChevronUp,
  Image as ImageIcon,
  ListChecks,
  Pencil,
  Plus,
  ShoppingBag,
  Tag,
  X,
} from 'lucide-react';
import {
  BonusEditorDialog,
  CameraCaptureModal,
  DailyNoteDialog,
  DeleteConfirmDialog,
  EditOrderDialog,
} from '../components/CommonDialogs';
import { OrderItemCard } from '../components/OrderItemCard';
import { calculateOrderValues, formatClp, formatPercent } from '../domain/calculations';
import { resolveDateTariffInfo } from '../domain/chileCalendar';
import { useAppState } from '../state/AppStateContext';
import type { BonusEntity, OrderEntity, ShiftType } from '../types/models';

export const TodayTab: React.FC = () => {
  const {
    selectedEntryDate,
    tariffConfig,
    manualHolidaysByDate,
    todaySummary,
    draft,
    updateDraft,
    receiptScanState,
    scanReceiptFile,
    retryLastReceiptScan,
    clearReceiptScan,
    addOrder,
    updateOrder,
    deleteOrder,
    saveDailyNote,
    saveBonus,
    deleteBonus,
    showSnackbar,
  } = useAppState();

  const [showScanSheet, setShowScanSheet] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [productsExpanded, setProductsExpanded] = useState(true);
  const [addingOrder, setAddingOrder] = useState(false);

  const [editingOrder, setEditingOrder] = useState<OrderEntity | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<OrderEntity | null>(null);
  const [showNoteDialog, setShowNoteDialog] = useState(false);
  const [bonusDialogState, setBonusDialogState] = useState<{
    open: boolean;
    editing: BonusEntity | null;
  }>({ open: false, editing: null });

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);

  const skuNum = parseInt(draft.skuText, 10);
  const hasValidSku = Number.isFinite(skuNum) && skuNum > 0;

  const livePreview = useMemo(() => {
    if (!hasValidSku) return null;
    const tariffInfo = resolveDateTariffInfo(selectedEntryDate, manualHolidaysByDate);
    return calculateOrderValues({
      skuCount: skuNum,
      isHolidayOrWeekend: tariffInfo.usesHolidayWeekendTariff,
      weekdayBaseClp: tariffConfig.weekdayBaseClp,
      weekendHolidayBaseClp: tariffConfig.weekendHolidayBaseClp,
      skuValueClp: tariffConfig.skuValueClp,
      minSkuCount: tariffConfig.minSkuCount,
      retentionPercent: tariffConfig.retentionPercent,
    });
  }, [hasValidSku, skuNum, selectedEntryDate, manualHolidaysByDate, tariffConfig]);

  const handleAddOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasValidSku || addingOrder) return;
    setAddingOrder(true);
    try {
      const created = await addOrder({
        dateIso: selectedEntryDate,
        orderCode: draft.orderCode,
        skuCount: skuNum,
        note: draft.note,
        shift: draft.shift,
      });
      updateDraft({
        orderCode: '',
        skuText: '',
        note: '',
      });
      clearReceiptScan();
      setProductsExpanded(true);
      showSnackbar(`Pedido agregado (${formatClp(created.estimatedNetClp)} neto est.)`);
    } finally {
      setAddingOrder(false);
    }
  };

  const handleCameraOption = () => {
    setShowScanSheet(false);
    const isCoarsePointer =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(pointer: coarse)').matches;
    if (isCoarsePointer && mobileCameraInputRef.current) {
      mobileCameraInputRef.current.click();
    } else if (typeof navigator.mediaDevices?.getUserMedia === 'function') {
      setShowCameraModal(true);
    } else if (mobileCameraInputRef.current) {
      mobileCameraInputRef.current.click();
    } else {
      showSnackbar('No se detectó cámara disponible en este navegador.');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProductsExpanded(true);
    void scanReceiptFile(file);
  };

  const hasDailyNote = Boolean(todaySummary.dailyNote?.note.trim());

  return (
    <div className="space-y-3">
      {/* Hidden inputs for gallery & mobile camera */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        className="hidden"
      />
      <input
        ref={mobileCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
      />

      {/* Block 1: Balance de Hoy */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
        <div className="flex items-center justify-between gap-2 mb-3">
          <h2 className="text-[16px] font-semibold text-[#102A43]">Balance de Hoy</h2>
          {todaySummary.orderCount > 0 ? (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/40 tabular-nums">
              {todaySummary.orderCount}{' '}
              {todaySummary.orderCount === 1 ? 'pedido' : 'pedidos'}
            </span>
          ) : (
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#E4EBF2] text-[#486581]">
              Jornada actual
            </span>
          )}
        </div>

        <div className="flex items-end justify-between gap-4">
          <div>
            <div className="text-[10.5px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
              LÍQUIDO
            </div>
            <div className="font-display font-bold text-[29px] leading-[34px] text-[#059669] tabular-nums mt-0.5">
              {formatClp(todaySummary.totalNetClp)}
            </div>
          </div>

          <div className="text-right">
            <div className="text-[10.5px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
              BRUTO
            </div>
            <div className="font-display font-bold text-[19px] leading-[24px] text-[#486581] tabular-nums mt-0.5">
              {formatClp(todaySummary.totalGrossClp)}
            </div>
          </div>
        </div>

        <div className="mt-3 pt-3 border-t border-[#D9E2EC] text-[12.5px] text-[#486581]">
          {todaySummary.orderCount > 0 || todaySummary.totalBonusesClp > 0 ? (
            <div className="space-y-0.5 tabular-nums">
              <p>
                {todaySummary.totalSkus} SKUs · Prom:{' '}
                {formatClp(todaySummary.avgNetPerOrderClp)} líq./pedido
                {todaySummary.totalBonusesClp > 0
                  ? ` · Bonos ${formatClp(todaySummary.totalBonusesClp)}`
                  : ''}
              </p>
              <p className="text-[#627D98]">
                Retención acumulada ({formatPercent(todaySummary.retentionPercentUsed)}): -
                {formatClp(todaySummary.retentionClp)}
              </p>
            </div>
          ) : (
            <p className="text-[#627D98]">
              Aún no registras pedidos hoy. Ingresa un pedido abajo para ver tu acumulado.
            </p>
          )}
        </div>
      </section>

      {/* Block 2: REGISTRAR PEDIDO */}
      <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
        <form onSubmit={handleAddOrder} className="space-y-3">
          <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
            REGISTRAR PEDIDO
          </div>

          {/* 3 Shift buttons */}
          <div className="grid grid-cols-3 gap-2">
            {(['AM', 'PM', 'FULL'] as ShiftType[]).map((s) => {
              const selected = draft.shift === s;
              return (
                <button
                  key={s}
                  type="button"
                  onClick={() => updateDraft({ shift: selected ? null : s })}
                  className={`h-11 rounded-full text-[13px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    selected
                      ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                      : 'bg-[#E4EBF2] text-[#486581] border border-[#D9E2EC] hover:bg-[#D9E2EC]'
                  }`}
                >
                  {s}
                </button>
              );
            })}
          </div>

          {/* Receipt scanner button */}
          <button
            type="button"
            disabled={receiptScanState.status === 'loading'}
            onClick={() => setShowScanSheet(true)}
            className="w-full h-12 rounded-[12px] bg-[#E6EEF6] text-[#102A43] border border-[#D9E2EC] hover:bg-[#DCE7F3] font-bold text-[14px] flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <Camera className="w-4 h-4" />
            Leer boleta / captura
          </button>

          {/* Conditional scanner loading / error banners */}
          {receiptScanState.status === 'loading' && (
            <div className="rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] px-3.5 py-2.5 flex items-center gap-3 text-[13px] font-semibold text-[#102A43]">
              <span className="w-4 h-4 rounded-full border-2 border-[#102A43] border-t-transparent animate-spin shrink-0" />
              <span>{receiptScanState.message}</span>
            </div>
          )}

          {receiptScanState.status === 'error' && (
            <div className="rounded-[12px] bg-[#FEE2E2] border border-[#DC2626]/30 p-3 text-[#DC2626] space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 text-[13px] font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{receiptScanState.message}</span>
                </div>
                <button
                  type="button"
                  aria-label="Cerrar error"
                  onClick={clearReceiptScan}
                  className="w-11 h-11 -m-2 rounded-full hover:bg-[#FECACA] flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {receiptScanState.canRetry && (
                <div>
                  <button
                    type="button"
                    onClick={() => void retryLastReceiptScan()}
                    className="min-h-[44px] px-2 inline-flex items-center text-[13px] font-bold underline hover:opacity-80 cursor-pointer"
                  >
                    Reintentar
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Field 1: SG / Order Code */}
          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              SG o número de orden (opcional)
            </label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                value={draft.orderCode}
                onChange={(e) =>
                  updateDraft({ orderCode: e.target.value.replace(/\D+/g, '') })
                }
                placeholder="Ej: 123456789012"
                className="w-full h-11 pl-3 pr-11 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] placeholder:text-[#627D98] focus:outline-none focus:border-[#102A43] tabular-nums"
              />
              {draft.orderCode && (
                <button
                  type="button"
                  aria-label="Limpiar código de orden"
                  onClick={() => updateDraft({ orderCode: '' })}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] hover:text-[#102A43] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Row: SKUs + OBS */}
          <div className="grid grid-cols-[1fr_1.3fr] gap-2.5">
            <div>
              <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                SKUs
              </label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  value={draft.skuText}
                  onChange={(e) =>
                    updateDraft({ skuText: e.target.value.replace(/\D+/g, '').slice(0, 5) })
                  }
                  placeholder="Ej: 12"
                  className="w-full h-11 pl-3 pr-11 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] placeholder:text-[#627D98] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
                {draft.skuText && (
                  <button
                    type="button"
                    aria-label="Limpiar SKUs"
                    onClick={() => updateDraft({ skuText: '' })}
                    className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] hover:text-[#102A43] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                OBS (opcional)
              </label>
              <input
                type="text"
                value={draft.note}
                onChange={(e) => updateDraft({ note: e.target.value })}
                placeholder="Nota"
                className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] placeholder:text-[#627D98] focus:outline-none focus:border-[#102A43]"
              />
            </div>
          </div>

          {/* Collapsible detected products card */}
          {receiptScanState.status === 'success' && (
            <div className="rounded-[12px] border border-[#D9E2EC] bg-[#F0F4F8]/70 overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2.5 gap-2">
                <button
                  type="button"
                  onClick={() => setProductsExpanded((v) => !v)}
                  className="min-h-[44px] flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <ListChecks className="w-4 h-4 text-[#102A43] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-bold text-[#102A43]">
                      Productos detectados ({receiptScanState.skuCount})
                    </div>
                    <div className="text-[11.5px] text-[#627D98]">
                      {productsExpanded
                        ? 'Verifica el conteo · Toca para ocultar'
                        : 'Toca para revisar la lista'}
                    </div>
                  </div>
                  {productsExpanded ? (
                    <ChevronUp className="w-4 h-4 text-[#486581] ml-auto shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#486581] ml-auto shrink-0" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Descartar lista detectada"
                  onClick={clearReceiptScan}
                  className="w-11 h-11 -mr-1.5 rounded-full hover:bg-[#D9E2EC] flex items-center justify-center text-[#486581] shrink-0 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {productsExpanded && (
                <div className="border-t border-[#D9E2EC] px-3 py-2 max-h-[170px] overflow-y-auto scroll-region no-scrollbar bg-white text-[12.5px] text-[#102A43] space-y-1">
                  {receiptScanState.products.length > 0 ? (
                    receiptScanState.products.map((prod, i) => (
                      <div key={i} className="py-0.5 tabular-nums">
                        <span className="font-semibold text-[#627D98] mr-1.5">{i + 1}.</span>
                        <span>{prod}</span>
                      </div>
                    ))
                  ) : (
                    <p className="text-[#486581] py-1">
                      Se detectaron {receiptScanState.skuCount} SKUs en la imagen.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Live preview pill */}
          {livePreview && (
            <div className="rounded-[12px] bg-[#ECFDF5] border border-[#059669]/25 px-3.5 py-2.5 tabular-nums">
              <div className="text-[13px] font-bold text-[#059669]">
                Base {formatClp(livePreview.appliedBaseClp)} + {livePreview.payableSkus} SKU ={' '}
                {formatClp(livePreview.estimatedNetClp)} neto
              </div>
              <div className="text-[12px] text-[#486581] mt-0.5">
                Bruto {formatClp(livePreview.grossClp)} · Ret. est. (
                {formatPercent(tariffConfig.retentionPercent)}) -
                {formatClp(livePreview.estimatedRetentionClp)}
              </div>
            </div>
          )}

          {/* Primary Add Order button */}
          <button
            type="submit"
            disabled={!hasValidSku || addingOrder}
            className="w-full h-12 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] active:scale-[0.99] transition-all disabled:opacity-45 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Agregar Pedido
          </button>
        </form>
      </section>

      {/* Block 3: Day action buttons (Obs. del día + Bono día) */}
      <div className="grid grid-cols-[1.2fr_1fr] gap-2.5">
        <button
          type="button"
          onClick={() => setShowNoteDialog(true)}
          className={`h-12 px-3 rounded-[14px] border font-bold text-[13.5px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
            hasDailyNote
              ? 'bg-[#FEF3C7] border-[#F59E0B] text-[#B45309]'
              : 'bg-white border-[#D9E2EC] text-[#102A43] hover:bg-[#E6EEF6]'
          }`}
        >
          <span>📝 Obs. del día{hasDailyNote ? ' ✓' : ''}</span>
        </button>

        <button
          type="button"
          onClick={() => setBonusDialogState({ open: true, editing: null })}
          className="h-12 px-3 rounded-[14px] bg-white border border-[#D9E2EC] text-[#102A43] hover:bg-[#E6EEF6] font-bold text-[13.5px] flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Tag className="w-4 h-4 text-[#D97706]" />
          <span>+ Bono día</span>
        </button>
      </div>

      {/* Block 4: Saved daily note banner */}
      {hasDailyNote && (
        <button
          type="button"
          onClick={() => setShowNoteDialog(true)}
          className="w-full min-h-[44px] text-left bg-white border border-[#D9E2EC] rounded-[18px] px-4 py-3 text-[13.5px] text-[#102A43] hover:bg-[#F0F4F8]/60 transition-colors cursor-pointer"
        >
          📝 {todaySummary.dailyNote?.note}
        </button>
      )}

      {/* Block 5: Day bonus cards */}
      {todaySummary.dayBonuses.length > 0 && (
        <div className="space-y-2">
          {todaySummary.dayBonuses.map((bonus) => (
            <div
              key={bonus.syncId}
              className="bg-[#FEF3C7] border border-[#F59E0B]/45 rounded-[18px] px-4 py-3 flex items-center justify-between gap-2.5"
            >
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-[#102A43] truncate">
                  Bono: {bonus.title}
                </div>
                <div className="text-[12px] text-[#B45309]">
                  {bonus.isGross ? 'Bruto (afecto a retención)' : 'Neto directo'}
                </div>
              </div>
              <div className="flex items-center gap-0.5 shrink-0 -mr-1.5">
                <span className="font-display font-bold text-[15px] text-[#102A43] tabular-nums mr-1">
                  +{formatClp(bonus.amountClp)}
                </span>
                <button
                  type="button"
                  aria-label="Editar bono"
                  onClick={() => setBonusDialogState({ open: true, editing: bonus })}
                  className="w-11 h-11 rounded-full hover:bg-[#FDE68A] flex items-center justify-center text-[#B45309] cursor-pointer"
                >
                  <Pencil className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Eliminar bono"
                  onClick={() => void deleteBonus(bonus)}
                  className="w-11 h-11 rounded-full hover:bg-[#FECACA] flex items-center justify-center text-[#DC2626] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Block 6: Day orders list */}
      {todaySummary.orders.length === 0 ? (
        <div className="bg-white border border-[#D9E2EC] rounded-[18px] p-6 text-center space-y-2">
          <div className="w-11 h-11 rounded-full bg-[#E6EEF6] text-[#486581] mx-auto flex items-center justify-center">
            <ShoppingBag className="w-5 h-5" />
          </div>
          <p className="text-[14px] font-semibold text-[#102A43]">
            Sin pedidos registrados hoy.
          </p>
          <p className="text-[12.5px] text-[#627D98]">
            Ingresa los SKUs arriba para comenzar.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 pt-1">
          <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98] px-1">
            PEDIDOS DEL DÍA ({todaySummary.orders.length})
          </div>
          <div className="space-y-2.5">
            {todaySummary.orders.map((order, idx) => (
              <OrderItemCard
                key={order.syncId}
                order={order}
                indexNumber={idx + 1}
                onEdit={(o) => setEditingOrder(o)}
                onDelete={(o) => setDeletingOrder(o)}
              />
            ))}
          </div>
        </div>
      )}

      {/* Bottom Sheet: Leer boleta o captura */}
      {showScanSheet &&
        createPortal(
          <div
            className="fixed left-0 right-0 z-50 bg-[#0B1F33]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center pt-[calc(12px+env(safe-area-inset-top,0px))]"
            style={{
              top: 'var(--visual-viewport-top, 0px)',
              height: 'var(--visual-viewport-height, 100dvh)',
            }}
            onClick={() => setShowScanSheet(false)}
          >
            <div
              className="bg-white w-full sm:max-w-[440px] rounded-t-[24px] sm:rounded-[20px] border border-[#D9E2EC] px-5 pt-5 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] sm:pb-5 space-y-3 shadow-2xl overflow-y-auto scroll-region no-scrollbar"
              style={{
                maxHeight:
                  'calc(min(100dvh, var(--visual-viewport-height, 100dvh)) - 24px - env(safe-area-inset-top, 0px))',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="w-10 h-1.5 bg-[#D9E2EC] rounded-full mx-auto sm:hidden" />
              <div>
                <h3 className="text-[18px] font-bold text-[#102A43]">
                  Leer boleta o captura
                </h3>
                <p className="text-[13px] text-[#486581] mt-1">
                  Elige una imagen de tu galería o toma una foto para detectar el código de orden y contar los SKUs.
                </p>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleCameraOption}
                  className="w-full p-3.5 rounded-[14px] border border-[#D9E2EC] bg-[#F0F4F8]/70 hover:bg-[#E6EEF6] flex items-center gap-3 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-[10px] bg-[#102A43] text-white flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[14px] font-bold text-[#102A43]">
                      Tomar foto con cámara
                    </div>
                    <div className="text-[12px] text-[#486581]">
                      Fotografía la boleta o pantalla directamente
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowScanSheet(false);
                    galleryInputRef.current?.click();
                  }}
                  className="w-full p-3.5 rounded-[14px] border border-[#D9E2EC] bg-[#F0F4F8]/70 hover:bg-[#E6EEF6] flex items-center gap-3 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-[10px] bg-[#E6EEF6] text-[#102A43] border border-[#D9E2EC] flex items-center justify-center shrink-0">
                    <ImageIcon className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[14px] font-bold text-[#102A43]">
                      Elegir captura desde galería
                    </div>
                    <div className="text-[12px] text-[#486581]">
                      Selecciona una captura de pantalla o foto guardada
                    </div>
                  </div>
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Modals */}
      {showCameraModal && (
        <CameraCaptureModal
          onClose={() => setShowCameraModal(false)}
          onCapture={(blob) => {
            setProductsExpanded(true);
            void scanReceiptFile(blob);
          }}
          onPermissionDenied={() =>
            showSnackbar('Permiso de cámara denegado. Habilítalo para tomar fotos.')
          }
        />
      )}

      {editingOrder && (
        <EditOrderDialog
          order={editingOrder}
          onClose={() => setEditingOrder(null)}
          onSave={async (data) => {
            await updateOrder({ order: editingOrder, ...data });
          }}
        />
      )}

      {deletingOrder && (
        <DeleteConfirmDialog
          title="Eliminar pedido"
          message={`¿Seguro que deseas eliminar este pedido de ${deletingOrder.skuCount} SKUs (${formatClp(deletingOrder.estimatedNetClp)} neto)?`}
          onClose={() => setDeletingOrder(null)}
          onConfirm={() => deleteOrder(deletingOrder)}
        />
      )}

      {showNoteDialog && (
        <DailyNoteDialog
          dateIso={selectedEntryDate}
          initialNote={todaySummary.dailyNote?.note ?? ''}
          onClose={() => setShowNoteDialog(false)}
          onSave={(txt) => saveDailyNote(selectedEntryDate, txt)}
        />
      )}

      {bonusDialogState.open && (
        <BonusEditorDialog
          editingBonus={bonusDialogState.editing}
          initialScopeType="DAY"
          retentionPercent={tariffConfig.retentionPercent}
          onClose={() => setBonusDialogState({ open: false, editing: null })}
          onSave={(data) =>
            saveBonus({
              editingBonus: bonusDialogState.editing,
              targetDateIso: selectedEntryDate,
              ...data,
            })
          }
        />
      )}
    </div>
  );
};
