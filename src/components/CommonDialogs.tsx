import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useKeyboardOpen } from '../hooks/useIOSViewport';
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  X,
} from 'lucide-react';
import { formatClp, formatPercent } from '../domain/calculations';
import {
  daysInMonth,
  formatDateTimeMillisEsCl,
  formatDayWeekdayAndShort,
  formatWeekRangeLabel,
  getChileHourMinute,
  parseDateIso,
  toDateIso,
  dayOfWeekIso,
} from '../domain/chileCalendar';
import type {
  BonusEntity,
  BonusScopeType,
  OrderEntity,
  ShiftType,
  SyncMergeConflictSummary,
  TariffConfig,
} from '../types/models';
import type { BackupPayloadV1, ExportRangeOption } from '../utils/exportBackup';

export const ModalBackdrop: React.FC<{
  onClose: () => void;
  children: React.ReactNode;
}> = ({ onClose, children }) => {
  const isKeyboardOpen = useKeyboardOpen();
  const content = (
    <div
      className={`fixed left-0 right-0 z-50 bg-[#0B1F33]/55 backdrop-blur-[2px] flex items-center justify-center px-4 pt-[calc(12px+env(safe-area-inset-top,0px))] ${
        isKeyboardOpen
          ? 'pb-3'
          : 'pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] min-[700px]:pb-4'
      }`}
      style={{
        top: 'var(--visual-viewport-top, 0px)',
        height: 'var(--visual-viewport-height, 100dvh)',
      }}
      onClick={onClose}
    >
      <div
        className="bg-white border border-[#D9E2EC] rounded-[20px] shadow-xl w-full max-w-[440px] overflow-y-auto scroll-region no-scrollbar p-5"
        style={{
          maxHeight:
            'min(100%, calc(min(100dvh, var(--visual-viewport-height, 100dvh)) - 24px - env(safe-area-inset-top, 0px)))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};

const ShiftChips: React.FC<{
  value: ShiftType | null;
  onChange: (next: ShiftType | null) => void;
}> = ({ value, onChange }) => (
  <div className="grid grid-cols-3 gap-2">
    {(['AM', 'PM', 'FULL'] as ShiftType[]).map((s) => {
      const selected = value === s;
      return (
        <button
          key={s}
          type="button"
          onClick={() => onChange(selected ? null : s)}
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
);

export const EditOrderDialog: React.FC<{
  order: OrderEntity;
  onClose: () => void;
  onSave: (data: {
    orderCode: string;
    skuCount: number;
    note: string;
    shift: ShiftType | null;
    hour: number;
    minute: number;
  }) => Promise<void>;
}> = ({ order, onClose, onSave }) => {
  const initialHm = getChileHourMinute(order.timestampMillis);
  const [orderCode, setOrderCode] = useState(order.orderCode);
  const [skuText, setSkuText] = useState(String(order.skuCount));
  const [hourText, setHourText] = useState(String(initialHm.hour).padStart(2, '0'));
  const [minText, setMinText] = useState(String(initialHm.minute).padStart(2, '0'));
  const [note, setNote] = useState(order.note);
  const [shift, setShift] = useState<ShiftType | null>(order.shift);
  const [saving, setSaving] = useState(false);

  const skuNum = parseInt(skuText, 10);
  const canSave = Number.isFinite(skuNum) && skuNum > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || saving) return;
    setSaving(true);
    const h = Math.min(23, Math.max(0, parseInt(hourText || '0', 10) || 0));
    const m = Math.min(59, Math.max(0, parseInt(minText || '0', 10) || 0));
    await onSave({ orderCode, skuCount: skuNum, note, shift, hour: h, minute: m });
    setSaving(false);
    onClose();
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <h2 className="text-[18px] font-bold text-[#102A43]">Editar pedido</h2>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            SG o número de orden (opcional)
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode="numeric"
              value={orderCode}
              onChange={(e) => setOrderCode(e.target.value.replace(/\D+/g, ''))}
              placeholder="Ej: 123456789012"
              className="w-full h-11 pl-3 pr-11 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {orderCode && (
              <button
                type="button"
                aria-label="Limpiar código de orden"
                onClick={() => setOrderCode('')}
                className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] hover:text-[#102A43] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[1.2fr_0.9fr_0.9fr] gap-2.5">
          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">SKUs</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                maxLength={5}
                value={skuText}
                onChange={(e) => setSkuText(e.target.value.replace(/\D+/g, '').slice(0, 5))}
                className="w-full h-11 pl-3 pr-11 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
              />
              {skuText && (
                <button
                  type="button"
                  aria-label="Limpiar SKUs"
                  onClick={() => setSkuText('')}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] hover:text-[#102A43] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">
              Hora (0-23)
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={hourText}
              onChange={(e) => setHourText(e.target.value.replace(/\D+/g, '').slice(0, 2))}
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">Min</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={minText}
              onChange={(e) => setMinText(e.target.value.replace(/\D+/g, '').slice(0, 2))}
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            OBS (opcional)
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Nota"
            className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43]"
          />
        </div>

        <div>
          <span className="block text-[12px] font-semibold text-[#486581] mb-1.5">
            Turno (opcional)
          </span>
          <ShiftChips value={shift} onChange={setShift} />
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
            disabled={!canSave || saving}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
          >
            Guardar
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};

export const AddOrderForDateDialog: React.FC<{
  dateIso: string;
  onClose: () => void;
  onAdd: (data: {
    orderCode: string;
    skuCount: number;
    note: string;
    shift: ShiftType | null;
    hour: number;
    minute: number;
  }) => Promise<void>;
}> = ({ dateIso, onClose, onAdd }) => {
  const [orderCode, setOrderCode] = useState('');
  const [skuText, setSkuText] = useState('');
  const [hourText, setHourText] = useState('14');
  const [minText, setMinText] = useState('00');
  const [note, setNote] = useState('');
  const [shift, setShift] = useState<ShiftType | null>(null);
  const [saving, setSaving] = useState(false);

  const skuNum = parseInt(skuText, 10);
  const canAdd = Number.isFinite(skuNum) && skuNum > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdd || saving) return;
    setSaving(true);
    const h = Math.min(23, Math.max(0, parseInt(hourText || '14', 10) || 0));
    const m = Math.min(59, Math.max(0, parseInt(minText || '0', 10) || 0));
    await onAdd({ orderCode, skuCount: skuNum, note, shift, hour: h, minute: m });
    setSaving(false);
    onClose();
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <h2 className="text-[18px] font-bold text-[#102A43]">
          Agregar pedido · {formatDayWeekdayAndShort(dateIso)}
        </h2>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            SG o número de orden (opcional)
          </label>
          <div className="relative">
            <input
              type="text"
              inputMode="numeric"
              value={orderCode}
              onChange={(e) => setOrderCode(e.target.value.replace(/\D+/g, ''))}
              placeholder="Ej: 123456789012"
              className="w-full h-11 pl-3 pr-11 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
            {orderCode && (
              <button
                type="button"
                aria-label="Limpiar código de orden"
                onClick={() => setOrderCode('')}
                className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-[1.2fr_0.9fr_0.9fr] gap-2.5">
          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">SKUs</label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                maxLength={5}
                value={skuText}
                onChange={(e) => setSkuText(e.target.value.replace(/\D+/g, '').slice(0, 5))}
                placeholder="Ej: 12"
                className="w-full h-11 pl-3 pr-11 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
              />
              {skuText && (
                <button
                  type="button"
                  aria-label="Limpiar SKUs"
                  onClick={() => setSkuText('')}
                  className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-[#627D98] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">Hora</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={hourText}
              onChange={(e) => setHourText(e.target.value.replace(/\D+/g, '').slice(0, 2))}
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-[#486581] mb-1">Min</label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={2}
              value={minText}
              onChange={(e) => setMinText(e.target.value.replace(/\D+/g, '').slice(0, 2))}
              className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            OBS (opcional)
          </label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Nota"
            className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43]"
          />
        </div>

        <div>
          <span className="block text-[12px] font-semibold text-[#486581] mb-1.5">
            Turno (opcional)
          </span>
          <ShiftChips value={shift} onChange={setShift} />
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
            disabled={!canAdd || saving}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
          >
            Agregar
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};

export const DeleteConfirmDialog: React.FC<{
  title: string;
  message: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}> = ({ title, message, onClose, onConfirm }) => {
  const [busy, setBusy] = useState(false);
  return (
    <ModalBackdrop onClose={onClose}>
      <div className="space-y-4">
        <h2 className="text-[18px] font-bold text-[#102A43]">{title}</h2>
        <p className="text-[14px] text-[#486581]">{message}</p>
        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm();
              setBusy(false);
              onClose();
            }}
            className="h-11 px-5 rounded-[12px] bg-[#DC2626] text-white text-[14px] font-bold hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
          >
            Eliminar
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};

export const DailyNoteDialog: React.FC<{
  dateIso: string;
  initialNote: string;
  onClose: () => void;
  onSave: (noteText: string) => Promise<void>;
}> = ({ dateIso, initialNote, onClose, onSave }) => {
  const [note, setNote] = useState(initialNote);
  const [saving, setSaving] = useState(false);

  return (
    <ModalBackdrop onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (saving) return;
          setSaving(true);
          await onSave(note);
          setSaving(false);
          onClose();
        }}
        className="space-y-3.5"
      >
        <h2 className="text-[18px] font-bold text-[#102A43]">
          Obs. del día · {formatDayWeekdayAndShort(dateIso)}
        </h2>
        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            Nota de la jornada
          </label>
          <textarea
            rows={4}
            maxLength={2000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Ej: Alta demanda en lácteos, bono horario aplicado..."
            className="w-full p-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] resize-y"
          />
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
            disabled={saving}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] cursor-pointer"
          >
            Guardar nota
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};

export const BonusEditorDialog: React.FC<{
  editingBonus: BonusEntity | null;
  initialScopeType: BonusScopeType;
  retentionPercent: number;
  onClose: () => void;
  onSave: (data: {
    scopeType: BonusScopeType;
    title: string;
    amountClp: number;
    isGross: boolean;
    note: string;
  }) => Promise<void>;
}> = ({ editingBonus, initialScopeType, retentionPercent, onClose, onSave }) => {
  const [scopeType, setScopeType] = useState<BonusScopeType>(
    editingBonus?.scopeType ?? initialScopeType
  );
  const [title, setTitle] = useState(editingBonus?.title ?? '');
  const [amountText, setAmountText] = useState(
    editingBonus ? String(editingBonus.amountClp) : ''
  );
  const [isGross, setIsGross] = useState(editingBonus?.isGross ?? false);
  const [note, setNote] = useState(editingBonus?.note ?? '');
  const [saving, setSaving] = useState(false);

  const amountNum = parseInt(amountText, 10);
  const canSave = title.trim().length > 0 && Number.isFinite(amountNum) && amountNum > 0;

  const quickConcepts = ['Bono horario', 'Asegurado', 'Bono fin de semana', 'Incentivo meta'];

  return (
    <ModalBackdrop onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!canSave || saving) return;
          setSaving(true);
          await onSave({ scopeType, title, amountClp: amountNum, isGross, note });
          setSaving(false);
          onClose();
        }}
        className="space-y-3.5"
      >
        <h2 className="text-[18px] font-bold text-[#102A43]">
          {editingBonus ? 'Editar bono' : 'Agregar bono adicional'}
        </h2>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setScopeType('DAY')}
            className={`h-11 rounded-[10px] text-[13px] font-semibold transition-colors cursor-pointer ${
              scopeType === 'DAY'
                ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
            }`}
          >
            Bono del día
          </button>
          <button
            type="button"
            onClick={() => setScopeType('WEEK')}
            className={`h-11 rounded-[10px] text-[13px] font-semibold transition-colors cursor-pointer ${
              scopeType === 'WEEK'
                ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
            }`}
          >
            Bono semanal
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {quickConcepts.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setTitle(c)}
              className="min-h-[44px] px-3 rounded-[8px] text-[12px] font-medium bg-[#FEF3C7] text-[#B45309] border border-[#F59E0B]/40 hover:bg-[#FDE68A] inline-flex items-center cursor-pointer"
            >
              {c}
            </button>
          ))}
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            Concepto del bono
          </label>
          <input
            type="text"
            maxLength={150}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ej: Bono horario PM"
            className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43]"
          />
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            Monto ($ CLP)
          </label>
          <input
            type="text"
            inputMode="numeric"
            maxLength={7}
            value={amountText}
            onChange={(e) => setAmountText(e.target.value.replace(/\D+/g, '').slice(0, 7))}
            placeholder="Ej: 5000"
            className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
          />
        </div>

        <div className="flex items-center justify-between gap-3 p-3 rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC]">
          <div>
            <div className="text-[13px] font-semibold text-[#102A43]">
              Afecto a retención (Bruto)
            </div>
            <div className="text-[12px] text-[#486581]">
              {isGross
                ? `Se descontará la retención (${formatPercent(retentionPercent)})`
                : 'Se suma directo al líquido'}
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={isGross}
            onClick={() => setIsGross((v) => !v)}
            className="w-12 h-11 flex items-center justify-center cursor-pointer shrink-0"
          >
            <span
              className={`w-12 h-7 rounded-full transition-colors p-0.5 flex items-center ${
                isGross ? 'bg-[#102A43]' : 'bg-[#CBD5E1]'
              }`}
            >
              <span
                className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                  isGross ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>
        </div>

        <div>
          <label className="block text-[12px] font-semibold text-[#486581] mb-1">
            Nota (opcional)
          </label>
          <input
            type="text"
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Detalle adicional"
            className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] text-[#102A43] focus:outline-none focus:border-[#102A43]"
          />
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
            disabled={!canSave || saving}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
          >
            Guardar bono
          </button>
        </div>
      </form>
    </ModalBackdrop>
  );
};

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];

export const ChileDatePickerModal: React.FC<{
  initialDateIso: string;
  onClose: () => void;
  onSelectDate: (dateIso: string) => void;
}> = ({ initialDateIso, onClose, onSelectDate }) => {
  const init = parseDateIso(initialDateIso);
  const [viewYear, setViewYear] = useState(init.year);
  const [viewMonth, setViewMonth] = useState(init.month);
  const [selectedIso, setSelectedIso] = useState(initialDateIso);

  const totalDays = daysInMonth(viewYear, viewMonth);
  const firstDow = dayOfWeekIso(toDateIso(viewYear, viewMonth, 1)); // 1..7
  const leadingBlanks = firstDow - 1;

  const prevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="space-y-3.5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={prevMonth}
            aria-label="Mes anterior"
            className="w-11 h-11 rounded-full hover:bg-[#F0F4F8] flex items-center justify-center text-[#102A43] cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <span className="text-[16px] font-bold text-[#102A43]">
            {MONTH_NAMES[viewMonth - 1]} {viewYear}
          </span>
          <button
            type="button"
            onClick={nextMonth}
            aria-label="Mes siguiente"
            className="w-11 h-11 rounded-full hover:bg-[#F0F4F8] flex items-center justify-center text-[#102A43] cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-[#627D98]">
          {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d, i) => (
            <div key={i} className="py-1">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: leadingBlanks }).map((_, i) => (
            <div key={`b-${i}`} />
          ))}
          {Array.from({ length: totalDays }).map((_, i) => {
            const day = i + 1;
            const iso = toDateIso(viewYear, viewMonth, day);
            const isSel = iso === selectedIso;
            return (
              <button
                key={iso}
                type="button"
                onClick={() => setSelectedIso(iso)}
                className={`h-11 rounded-full text-[13px] font-semibold tabular-nums transition-colors cursor-pointer ${
                  isSel
                    ? 'bg-[#102A43] text-white'
                    : 'text-[#102A43] hover:bg-[#E6EEF6]'
                }`}
              >
                {day}
              </button>
            );
          })}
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
            onClick={() => {
              onSelectDate(selectedIso);
              onClose();
            }}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] cursor-pointer"
          >
            Elegir fecha
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};

export const ExportOptionsDialog: React.FC<{
  selectedWeekMondayIso: string;
  onClose: () => void;
  onExport: (format: 'PDF' | 'CSV', range: ExportRangeOption) => void;
}> = ({ selectedWeekMondayIso, onClose, onExport }) => {
  const [format, setFormat] = useState<'PDF' | 'CSV'>('PDF');
  const [range, setRange] = useState<ExportRangeOption>('CURRENT_WEEK');

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="space-y-4">
        <h2 className="text-[18px] font-bold text-[#102A43]">Exportar reporte</h2>

        <div>
          <span className="block text-[12px] font-semibold text-[#486581] mb-2">
            Formato del archivo
          </span>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setFormat('PDF')}
              className={`h-11 rounded-[12px] text-[13px] font-bold cursor-pointer ${
                format === 'PDF'
                  ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                  : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
              }`}
            >
              PDF (Reporte)
            </button>
            <button
              type="button"
              onClick={() => setFormat('CSV')}
              className={`h-11 rounded-[12px] text-[13px] font-bold cursor-pointer ${
                format === 'CSV'
                  ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                  : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
              }`}
            >
              CSV / Excel
            </button>
          </div>
        </div>

        <div>
          <span className="block text-[12px] font-semibold text-[#486581] mb-2">
            Rango de datos
          </span>
          <div className="space-y-2">
            {(
              [
                { key: 'CURRENT_WEEK', label: 'Semana actual (L–D)' },
                {
                  key: 'SELECTED_WEEK',
                  label: `Semana seleccionada (${formatWeekRangeLabel(selectedWeekMondayIso)})`,
                },
                { key: 'FULL_HISTORY', label: 'Historial completo' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setRange(opt.key)}
                className={`w-full h-11 px-3.5 rounded-[12px] text-left text-[13px] font-semibold cursor-pointer ${
                  range === opt.key
                    ? 'bg-[#E6EEF6] text-[#102A43] border-[1.5px] border-[#102A43]'
                    : 'bg-[#F0F4F8] text-[#486581] border border-[#D9E2EC]'
                }`}
              >
                {opt.label}
              </button>
            ))}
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
            type="button"
            onClick={() => {
              onExport(format, range);
              onClose();
            }}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] cursor-pointer"
          >
            Guardar archivo
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};

export const RestoreConfirmDialog: React.FC<{
  backup: BackupPayloadV1;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}> = ({ backup, onClose, onConfirm }) => {
  const [busy, setBusy] = useState(false);

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="space-y-4">
        <h2 className="text-[18px] font-bold text-[#102A43]">¿Restaurar respaldo?</h2>
        <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3.5 text-[13px] text-[#486581] space-y-1.5 tabular-nums">
          <div className="flex justify-between">
            <span>Pedidos:</span>
            <strong className="text-[#102A43]">{backup.orders.length}</strong>
          </div>
          <div className="flex justify-between">
            <span>Notas diarias:</span>
            <strong className="text-[#102A43]">{backup.dailyNotes.length}</strong>
          </div>
          <div className="flex justify-between">
            <span>Bonos:</span>
            <strong className="text-[#102A43]">{backup.bonuses.length}</strong>
          </div>
          <div className="text-[#102A43] font-medium">
            • {backup.walletMovements.length} movimientos en Billetera
          </div>
          <div className="text-[#102A43] font-medium">
            • {backup.receivedPayments.length} pagos recibidos
          </div>
          <div className="flex justify-between">
            <span>Fecha de respaldo:</span>
            <strong className="text-[#102A43]">
              {formatDateTimeMillisEsCl(backup.exportedAtMillis)}
            </strong>
          </div>
          <div className="flex justify-between">
            <span>Tarifas (L–V / S–D):</span>
            <strong className="text-[#102A43]">
              {formatClp(backup.tariffConfig.weekdayBaseClp)} /{' '}
              {formatClp(backup.tariffConfig.weekendHolidayBaseClp)}
            </strong>
          </div>
        </div>
        <p className="text-[12.5px] text-[#627D98]">
          Esta acción reemplazará tus datos locales actuales por los del archivo seleccionado.
        </p>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm();
              setBusy(false);
              onClose();
            }}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] disabled:opacity-50 cursor-pointer"
          >
            Sí, restaurar
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};

export const SkuTariffApplyScopeDialog: React.FC<{
  nextConfig: TariffConfig;
  onClose: () => void;
  onSelectScope: (recalculateExisting: boolean) => Promise<void>;
}> = ({ nextConfig, onClose, onSelectScope }) => {
  const [busy, setBusy] = useState(false);

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="space-y-4">
        <h2 className="text-[18px] font-bold text-[#102A43]">
          ¿Cómo deseas aplicar este cambio de tarifa?
        </h2>
        <div className="rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] p-3 text-[13px] text-[#102A43] space-y-1 tabular-nums">
          <div className="font-bold">
            {formatClp(nextConfig.skuValueClp)} por SKU a partir del producto #{nextConfig.minSkuCount}
          </div>
          <div className="text-[#486581] text-[12px]">
            Base L–V {formatClp(nextConfig.weekdayBaseClp)} · Sáb/Dom/Fest{' '}
            {formatClp(nextConfig.weekendHolidayBaseClp)} · Retención{' '}
            {formatPercent(nextConfig.retentionPercent)}
          </div>
        </div>

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onSelectScope(false);
              setBusy(false);
            }}
            className="w-full text-left p-3.5 rounded-[14px] border border-[#D9E2EC] bg-white hover:bg-[#F0F4F8] transition-colors cursor-pointer"
          >
            <div className="text-[14px] font-bold text-[#102A43]">Solo los futuros</div>
            <div className="text-[12.5px] text-[#486581] mt-0.5">
              No modifica tus pedidos anteriores; aplica esta regla solo a los nuevos pedidos que registres.
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onSelectScope(true);
              setBusy(false);
            }}
            className="w-full text-left p-3.5 rounded-[14px] border border-[#102A43] bg-[#E6EEF6]/70 hover:bg-[#E6EEF6] transition-colors cursor-pointer"
          >
            <div className="text-[14px] font-bold text-[#102A43]">Cambiar todos</div>
            <div className="text-[12.5px] text-[#486581] mt-0.5">
              Recalcula todos tus pedidos ya guardados usando este nuevo valor y cantidad mínima de SKU.
            </div>
          </button>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="h-11 px-4 rounded-[12px] text-[14px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};

export const SyncConflictConfirmDialog: React.FC<{
  summary: SyncMergeConflictSummary;
  onCancel: () => Promise<void>;
  onConfirm: () => Promise<void>;
}> = ({ summary, onCancel, onConfirm }) => {
  const [busy, setBusy] = useState(false);

  return (
    <ModalBackdrop onClose={() => undefined}>
      <div className="space-y-4">
        <div className="flex items-center gap-2.5 text-[#D97706]">
          <AlertTriangle className="w-5 h-5 shrink-0" />
          <h2 className="text-[18px] font-bold text-[#102A43]">
            Confirmar combinación de datos
          </h2>
        </div>

        <p className="text-[13.5px] text-[#486581]">
          Tu cuenta de Google tiene cambios más recientes en la nube que modificarán tus datos locales:
        </p>

        <div className="rounded-[12px] bg-[#FEF3C7]/60 border border-[#F59E0B]/40 p-3.5 text-[13px] text-[#102A43] space-y-1 tabular-nums">
          <div>Subidas a la nube: <strong>{summary.uploadCount}</strong></div>
          <div>Inserciones locales: <strong>{summary.insertLocalCount}</strong></div>
          <div>Sobrescrituras locales: <strong>{summary.overwriteLocalCount}</strong></div>
          <div>Borrados locales: <strong>{summary.deleteLocalCount}</strong></div>
          {summary.tariffWillOverwriteLocal && (
            <div>Tarifas locales: <strong>Se actualizarán desde la nube</strong></div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onCancel();
              setBusy(false);
            }}
            className="h-11 px-4 rounded-[12px] text-[13px] font-semibold text-[#486581] hover:bg-[#F0F4F8] cursor-pointer"
          >
            Cancelar sin cambiar datos
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await onConfirm();
              setBusy(false);
            }}
            className="h-11 px-5 rounded-[12px] bg-[#102A43] text-white text-[14px] font-bold hover:bg-[#1B3B5A] cursor-pointer"
          >
            Sí, sincronizar
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
};

export const CameraCaptureModal: React.FC<{
  onClose: () => void;
  onCapture: (blob: Blob) => void;
  onPermissionDenied: () => void;
}> = ({ onClose, onCapture, onPermissionDenied }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    navigator.mediaDevices
      ?.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      })
      .then((stream) => {
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        setReady(true);
      })
      .catch(() => {
        onPermissionDenied();
        onClose();
      });

    return () => {
      active = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, [onClose, onPermissionDenied]);

  const takeSnapshot = () => {
    const video = videoRef.current;
    if (!video) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (blob) {
          onCapture(blob);
          onClose();
        }
      },
      'image/jpeg',
      0.92
    );
  };

  return (
    <ModalBackdrop onClose={onClose}>
      <div className="space-y-3.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[17px] font-bold text-[#102A43]">Tomar foto con cámara</h2>
          <button
            type="button"
            aria-label="Cerrar cámara"
            onClick={onClose}
            className="w-11 h-11 -mr-1.5 rounded-full hover:bg-[#F0F4F8] flex items-center justify-center text-[#486581] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="rounded-[14px] overflow-hidden bg-[#0B1F33] aspect-[3/4] flex items-center justify-center">
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="w-full h-full object-cover"
          />
        </div>

        <button
          type="button"
          disabled={!ready}
          onClick={takeSnapshot}
          className="w-full h-12 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] disabled:opacity-50 cursor-pointer"
        >
          <Camera className="w-4 h-4" />
          Capturar boleta
        </button>
      </div>
    </ModalBackdrop>
  );
};
