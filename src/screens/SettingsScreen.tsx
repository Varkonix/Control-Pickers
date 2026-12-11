import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Cloud,
  CloudOff,
  Download,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import {
  BonusEditorDialog,
  ChileDatePickerModal,
  ExportOptionsDialog,
  RestoreConfirmDialog,
  SkuTariffApplyScopeDialog,
  SyncConflictConfirmDialog,
} from '../components/CommonDialogs';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useKeyboardOpen } from '../hooks/useIOSViewport';
import { formatClp, parseRetentionInput } from '../domain/calculations';
import {
  formatDateTimeMillisEsCl,
  formatShortChipDate,
  getPaymentPeriodBounds,
  getPaymentPeriodFullTitle,
  getChileTodayIso,
  resolveDateTariffInfo,
  weekMondayIso,
} from '../domain/chileCalendar';
import {
  isAnalyticsEnabled,
  setAnalyticsEnabled as setAnalyticsEnabledPref,
} from '../firebase/analytics';
import { useAppState } from '../state/AppStateContext';
import type { BonusEntity, PaymentPeriodType, TariffConfig } from '../types/models';
import {
  exportCsvReport,
  exportJsonBackup,
  exportPdfReport,
  filterDataByExportRange,
  parseAndValidateBackupJson,
  type BackupPayloadV1,
} from '../utils/exportBackup';

export const SettingsScreen: React.FC<{
  onBack: () => void;
}> = ({ onBack }) => {
  const isKeyboardOpen = useKeyboardOpen();
  const {
    liveDate,
    selectedEntryDate,
    selectedWeekMonday,
    tariffConfig,
    orders,
    dailyNotes,
    dailyNotesByDate,
    bonuses,
    manualHolidays,
    manualHolidaysByDate,
    walletMovements,
    receivedPayments,
    tombstones,
    saveTariffConfigChanges,
    toggleManualHoliday,
    saveBonus,
    deleteBonus,
    markBackupExported,
    restoreFromBackup,
    syncState,
    signInWithGoogle,
    signOutGoogle,
    syncNow,
    confirmPendingMerge,
    cancelPendingMerge,
    showSnackbar,
  } = useAppState();

  const [weekdayText, setWeekdayText] = useState(String(tariffConfig.weekdayBaseClp));
  const [weekendText, setWeekendText] = useState(
    String(tariffConfig.weekendHolidayBaseClp)
  );
  const [skuValueText, setSkuValueText] = useState(String(tariffConfig.skuValueClp));
  const [minSkuText, setMinSkuText] = useState(String(tariffConfig.minSkuCount));
  const [retentionText, setRetentionText] = useState(
    String(tariffConfig.retentionPercent)
  );
  const [periodType, setPeriodType] = useState<PaymentPeriodType>(
    tariffConfig.paymentPeriodType
  );

  const [holidayTargetDate, setHolidayTargetDate] = useState(selectedEntryDate);
  const [showHolidayPicker, setShowHolidayPicker] = useState(false);

  const [bonusModal, setBonusModal] = useState<{
    open: boolean;
    editing: BonusEntity | null;
  }>({ open: false, editing: null });

  const [showExportModal, setShowExportModal] = useState(false);
  const [pendingRestoreBackup, setPendingRestoreBackup] =
    useState<BackupPayloadV1 | null>(null);
  const [pendingScopeTariff, setPendingScopeTariff] = useState<TariffConfig | null>(
    null
  );
  const [analyticsEnabled, setAnalyticsEnabled] = useState<boolean>(() =>
    isAnalyticsEnabled()
  );

  const restoreFileInputRef = useRef<HTMLInputElement | null>(null);

  const weekdayNum = parseInt(weekdayText, 10);
  const weekendNum = parseInt(weekendText, 10);
  const skuValueNum = parseInt(skuValueText, 10);
  const minSkuNum = parseInt(minSkuText, 10);
  const retentionNum = parseRetentionInput(retentionText);

  const isMinSkuError = !minSkuText || !Number.isFinite(minSkuNum) || minSkuNum < 1;

  const isFormValid =
    weekdayText.length > 0 &&
    Number.isFinite(weekdayNum) &&
    weekdayNum >= 0 &&
    weekendText.length > 0 &&
    Number.isFinite(weekendNum) &&
    weekendNum >= 0 &&
    skuValueText.length > 0 &&
    Number.isFinite(skuValueNum) &&
    skuValueNum >= 0 &&
    !isMinSkuError &&
    retentionNum !== null;

  const currentPeriodPreview = useMemo(
    () => getPaymentPeriodBounds(liveDate, periodType),
    [liveDate, periodType]
  );

  const holidayDateInfo = useMemo(
    () => resolveDateTariffInfo(holidayTargetDate, manualHolidaysByDate),
    [holidayTargetDate, manualHolidaysByDate]
  );

  const handleSaveSettings = async () => {
    if (!isFormValid || retentionNum === null) return;

    const nextConfig: TariffConfig = {
      ...tariffConfig,
      weekdayBaseClp: weekdayNum,
      weekendHolidayBaseClp: weekendNum,
      skuValueClp: skuValueNum,
      minSkuCount: minSkuNum,
      retentionPercent: retentionNum,
      paymentPeriodType: periodType,
      updatedAtMillis: Date.now(),
    };

    const tariffChanged =
      nextConfig.weekdayBaseClp !== tariffConfig.weekdayBaseClp ||
      nextConfig.weekendHolidayBaseClp !== tariffConfig.weekendHolidayBaseClp ||
      nextConfig.skuValueClp !== tariffConfig.skuValueClp ||
      nextConfig.minSkuCount !== tariffConfig.minSkuCount ||
      Math.abs(nextConfig.retentionPercent - tariffConfig.retentionPercent) > 0.0001;

    if (tariffChanged) {
      setPendingScopeTariff(nextConfig);
    } else {
      await saveTariffConfigChanges(nextConfig, false);
      onBack();
    }
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseAndValidateBackupJson(text);
      setPendingRestoreBackup(parsed);
    } catch (err: unknown) {
      showSnackbar(
        err instanceof Error ? err.message : 'No se pudo leer el archivo de respaldo.'
      );
    }
  };

  const syncPhaseLabel = (() => {
    if (syncState.statusDetail) return syncState.statusDetail;
    switch (syncState.phase) {
      case 'CHECKING':
        return 'Verificando cambios en la nube...';
      case 'SYNCING':
        return 'Sincronizando cambios...';
      case 'AWAITING_CONFIRMATION':
        return 'Esperando confirmación para combinar datos';
      case 'ERROR':
        return 'Error al sincronizar';
      case 'OFFLINE':
        return 'Sin internet · Los cambios locales se subirán al reconectar';
      case 'SYNCED':
        return 'Sincronización en tiempo real activa';
      default:
        return 'Desactivada';
    }
  })();

  return (
    <div className="h-[100dvh] w-full bg-[#F0F4F8] flex flex-col overflow-hidden">
      <input
        ref={restoreFileInputRef}
        type="file"
        accept="application/json,text/plain,.json"
        onChange={handleRestoreFileChange}
        className="hidden"
      />

      {/* Fixed top header */}
      <header
        className="shrink-0 z-30 w-full pb-3.5 text-white shadow-sm"
        style={{
          background: 'linear-gradient(180deg, #0B1F33 0%, #1B3B5A 100%)',
          paddingTop: 'calc(0.875rem + env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(1rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(1rem, env(safe-area-inset-right, 0px))',
        }}
      >
        <div className="max-w-[640px] mx-auto flex items-center gap-3">
          <button
            type="button"
            aria-label="Volver"
            onClick={onBack}
            className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-display font-bold text-[19px] leading-[24px] truncate">
              Configuración
            </h1>
            <p className="text-[12px] text-[#CBD5E1] truncate">
              Tarifas, liquidación, bonos y copias de respaldo
            </p>
          </div>
        </div>
      </header>

      {/* Scrollable cards */}
      <main
        className="flex-1 min-h-0 overflow-y-auto scroll-region no-scrollbar px-safe pt-4"
        style={{
          paddingBottom: isKeyboardOpen
            ? 'calc(1.5rem + var(--keyboard-height, 0px))'
            : 'calc(5.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div className="max-w-[640px] mx-auto space-y-3">
          {/* Card 1: TARIFAS BASE Y POR SKU */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3.5">
            <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
              TARIFAS BASE Y POR SKU (BRUTO CLP)
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                Base lunes a viernes ($)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={weekdayText}
                onChange={(e) => setWeekdayText(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                Base sábado, domingo y festivos ($)
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={weekendText}
                onChange={(e) => setWeekendText(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  Valor por SKU ($)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  value={skuValueText}
                  onChange={(e) =>
                    setSkuValueText(e.target.value.replace(/\D+/g, '').slice(0, 5))
                  }
                  className="w-full h-11 px-3 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                  SKU mínimo
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={minSkuText}
                  onChange={(e) =>
                    setMinSkuText(e.target.value.replace(/\D+/g, '').slice(0, 3))
                  }
                  className={`w-full h-11 px-3 rounded-[12px] border text-[16px] font-semibold text-[#102A43] focus:outline-none tabular-nums ${
                    isMinSkuError
                      ? 'border-[#DC2626] bg-[#FEE2E2]/40'
                      : 'border-[#D9E2EC] focus:border-[#102A43]'
                  }`}
                />
              </div>
            </div>

            <div
              className={`rounded-[12px] p-3 text-[12.5px] font-medium ${
                isMinSkuError
                  ? 'bg-[#FEE2E2] text-[#DC2626]'
                  : 'bg-[#E6EEF6] text-[#102A43]'
              }`}
            >
              {isMinSkuError
                ? 'Ingresa un SKU mínimo entero igual o mayor a 1.'
                : minSkuNum === 1
                  ? `Paga ${formatClp(Number.isFinite(skuValueNum) ? skuValueNum : 0)} desde el 1er producto.`
                  : `Primeros ${minSkuNum - 1} productos incluidos en la base; paga ${formatClp(Number.isFinite(skuValueNum) ? skuValueNum : 0)} desde el producto #${minSkuNum}.`}
            </div>

            <p className="text-[12px] text-[#627D98]">
              Al guardar cambios de tarifa, podrás elegir aplicarlos solo a futuros pedidos o recalcular todos los registros.
            </p>
          </section>

          {/* Card 2: RETENCIÓN Y CICLO DE LIQUIDACIÓN */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3.5">
            <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
              RETENCIÓN Y CICLO DE LIQUIDACIÓN
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-[#486581] mb-1">
                Retención tributaria sobre bruto (%)
              </label>
              <div className="relative">
                <input
                  type="text"
                  inputMode="decimal"
                  maxLength={6}
                  value={retentionText}
                  onChange={(e) =>
                    setRetentionText(e.target.value.replace(/[^\d.,]/g, '').slice(0, 6))
                  }
                  className="w-full h-11 pl-3 pr-9 rounded-[12px] border border-[#D9E2EC] text-[16px] font-semibold text-[#102A43] focus:outline-none focus:border-[#102A43] tabular-nums"
                />
                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-bold text-[#486581]">
                  %
                </span>
              </div>
            </div>

            <div className="space-y-2">
              {(
                [
                  'WEEKLY_MONDAY',
                  'BIWEEKLY_1_15_16_END',
                  'MONTHLY_1',
                ] as PaymentPeriodType[]
              ).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setPeriodType(opt)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-[12px] border flex items-center gap-3 text-left cursor-pointer ${
                    periodType === opt
                      ? 'bg-[#E6EEF6] border-[#102A43] text-[#102A43]'
                      : 'bg-white border-[#D9E2EC] text-[#486581] hover:bg-[#F0F4F8]'
                  }`}
                >
                  <span
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      periodType === opt ? 'border-[#102A43]' : 'border-[#94A3B8]'
                    }`}
                  >
                    {periodType === opt && (
                      <span className="w-2.5 h-2.5 rounded-full bg-[#102A43]" />
                    )}
                  </span>
                  <span className="text-[13.5px] font-semibold">
                    {getPaymentPeriodFullTitle(opt)}
                  </span>
                </button>
              ))}
            </div>

            <p className="text-[12.5px] font-medium text-[#486581]">
              Período vigente: {currentPeriodPreview.subtitle}
            </p>
          </section>

          {/* Card 3: DÍAS FESTIVOS PERSONALIZADOS */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
                DÍAS FESTIVOS PERSONALIZADOS
              </span>
              <button
                type="button"
                onClick={() => setShowHolidayPicker(true)}
                className="inline-flex items-center gap-1.5 px-3 min-h-[44px] rounded-[10px] bg-[#E6EEF6] text-[#102A43] hover:bg-[#D9E2EC] text-[12.5px] font-bold cursor-pointer"
              >
                <Calendar className="w-4 h-4" />
                <span>{formatShortChipDate(holidayTargetDate)}</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#102A43]">
                  Aplicar tarifa de feriado
                </div>
                <p className="text-[12.5px] text-[#486581] mt-0.5">
                  {holidayDateInfo.officialHolidayName
                    ? `Ya es feriado legal en Chile (${holidayDateInfo.officialHolidayName}).`
                    : holidayDateInfo.isWeekend
                      ? 'Esta fecha corresponde a fin de semana (tarifa festiva automática).'
                      : holidayDateInfo.manualHoliday?.isHoliday
                        ? 'Activado manualmente como día festivo.'
                        : 'Actívalo si hubo tarifa especial de feriado en esta fecha.'}
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={Boolean(holidayDateInfo.manualHoliday?.isHoliday)}
                onClick={() =>
                  void toggleManualHoliday(
                    holidayTargetDate,
                    !holidayDateInfo.manualHoliday?.isHoliday
                  )
                }
                className="w-12 h-11 flex items-center justify-center cursor-pointer shrink-0"
              >
                <span
                  className={`w-12 h-7 rounded-full transition-colors p-0.5 flex items-center ${
                    holidayDateInfo.manualHoliday?.isHoliday
                      ? 'bg-[#D97706]'
                      : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                      holidayDateInfo.manualHoliday?.isHoliday
                        ? 'translate-x-5'
                        : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </section>

          {/* Card 4: BONOS E INCENTIVOS MANUALES */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold tracking-[0.6px] uppercase text-[#627D98]">
                  BONOS E INCENTIVOS MANUALES
                </div>
                <p className="text-[12.5px] text-[#486581] mt-0.5">
                  Registra metas cumplidas, mínimos asegurados o extras por jornada
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBonusModal({ open: true, editing: null })}
                className="h-11 px-3.5 rounded-[10px] bg-[#FEF3C7] border border-[#F59E0B]/40 text-[#B45309] text-[12.5px] font-bold inline-flex items-center gap-1 hover:bg-[#FDE68A] shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar
              </button>
            </div>

            {bonuses.length === 0 ? (
              <p className="text-[13px] text-[#627D98]">
                Aún no has agregado bonos adicionales.
              </p>
            ) : (
              <div className="space-y-2">
                {bonuses.map((b) => (
                  <div
                    key={b.syncId}
                    className="rounded-[14px] bg-[#FEF3C7] border border-[#F59E0B]/45 px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-bold text-[#102A43] truncate">
                        {b.title}
                      </div>
                      <div className="text-[12px] text-[#B45309] tabular-nums">
                        {b.scopeType === 'WEEK'
                          ? `Semana del ${b.targetKey}`
                          : `Fecha ${b.targetKey}`}{' '}
                        · {b.isGross ? 'Bruto' : 'Neto directo'}
                      </div>
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0 -mr-1.5">
                      <span className="font-display font-bold text-[14.5px] text-[#102A43] tabular-nums mr-1">
                        +{formatClp(b.amountClp)}
                      </span>
                      <button
                        type="button"
                        aria-label="Editar bono"
                        onClick={() => setBonusModal({ open: true, editing: b })}
                        className="w-11 h-11 rounded-full hover:bg-[#FDE68A] flex items-center justify-center text-[#B45309] cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label="Eliminar bono"
                        onClick={() => void deleteBonus(b)}
                        className="w-11 h-11 rounded-full hover:bg-[#FECACA] flex items-center justify-center text-[#DC2626] cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Card 5: Reportes y Copias de Seguridad */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
            <div>
              <h2 className="text-[16px] font-semibold text-[#102A43]">
                Reportes y Copias de Seguridad
              </h2>
              <p className="text-[12.5px] text-[#486581] mt-0.5">
                Genera informes detallados para tu control personal o guarda una copia íntegra de tu historial en tu dispositivo.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowExportModal(true)}
              className="w-full h-12 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Exportar reporte (PDF / CSV)
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const exportedAt = exportJsonBackup({
                    tariffConfig,
                    orders,
                    dailyNotes,
                    bonuses,
                    manualHolidays,
                    walletMovements,
                    receivedPayments,
                    syncTombstones: tombstones,
                  });
                  markBackupExported(exportedAt);
                }}
                className="h-11 px-3 rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] text-[#102A43] text-[13px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#D9E2EC] cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Respaldar datos (JSON)
              </button>

              <button
                type="button"
                onClick={() => restoreFileInputRef.current?.click()}
                className="h-11 px-3 rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] text-[#102A43] text-[13px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#D9E2EC] cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Restaurar copia
              </button>
            </div>

            <p className="text-[12px] text-[#627D98] tabular-nums">
              {tariffConfig.lastBackupMillis
                ? `Último respaldo: ${formatDateTimeMillisEsCl(tariffConfig.lastBackupMillis)}`
                : 'Aún no has creado un respaldo.'}
            </p>
          </section>

          {/* Card 6: Sincronización */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)] space-y-3">
            <div className="flex items-center gap-2.5">
              {syncState.phase === 'CHECKING' || syncState.phase === 'SYNCING' ? (
                <RefreshCw className="w-5 h-5 text-[#102A43] animate-spin" />
              ) : syncState.userUid ? (
                <Cloud className="w-5 h-5 text-[#059669]" />
              ) : (
                <CloudOff className="w-5 h-5 text-[#627D98]" />
              )}
              <h2 className="text-[16px] font-semibold text-[#102A43]">Sincronización</h2>
            </div>

            {!syncState.userUid ? (
              <div className="space-y-3">
                <p className="text-[12.5px] text-[#486581]">
                  Opcional: inicia sesión con Google para respaldar y sincronizar tus pedidos, notas, bonos y tarifas en tiempo real entre dispositivos. Si no inicias sesión, todo sigue guardándose solo en este teléfono.
                </p>
                <button
                  type="button"
                  disabled={syncState.phase === 'CHECKING'}
                  onClick={() => void signInWithGoogle()}
                  className="w-full h-12 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] disabled:opacity-60 cursor-pointer"
                >
                  {syncState.phase === 'CHECKING' ? (
                    <>
                      <span className="w-4 h-4 rounded-full border-2 border-white border-t-transparent animate-spin" />
                      <span>Conectando con Google...</span>
                    </>
                  ) : (
                    <span>Iniciar sesión con Google</span>
                  )}
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-[12px] bg-[#F0F4F8] border border-[#D9E2EC] p-3 text-[13px] space-y-1">
                  <div className="font-bold text-[#102A43]">
                    {syncState.userName || syncState.userEmail || 'Cuenta de Google conectada'}
                  </div>
                  {syncState.userName && syncState.userEmail && (
                    <div className="text-[12px] text-[#486581]">{syncState.userEmail}</div>
                  )}
                  <div className="text-[12.5px] font-medium text-[#059669]">
                    {syncPhaseLabel}
                  </div>
                  {syncState.lastCloudSyncMillis && (
                    <div className="text-[11.5px] text-[#627D98] tabular-nums">
                      Última sincronización:{' '}
                      {formatDateTimeMillisEsCl(syncState.lastCloudSyncMillis)}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={
                      syncState.phase === 'CHECKING' || syncState.phase === 'SYNCING'
                    }
                    onClick={() => void syncNow()}
                    className="h-11 px-3 rounded-[12px] bg-[#E6EEF6] border border-[#D9E2EC] text-[#102A43] text-[13px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#D9E2EC] disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    Sincronizar ahora
                  </button>

                  <button
                    type="button"
                    onClick={() => void signOutGoogle()}
                    className="h-11 px-3 rounded-[12px] bg-[#FEE2E2] text-[#DC2626] text-[13px] font-bold flex items-center justify-center gap-1.5 hover:bg-[#FECACA] cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    Cerrar sesión
                  </button>
                </div>
              </div>
            )}

            {syncState.errorMessage && (
              <p className="text-[12.5px] font-medium text-[#DC2626]">
                {syncState.errorMessage}
              </p>
            )}
          </section>

          {/* Card 7: Estadísticas de uso anónimas */}
          <section className="bg-white border border-[#D9E2EC] rounded-[18px] p-4 shadow-[0_1px_2px_rgba(16,42,67,0.04)]">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-[#102A43]">
                  Compartir estadísticas de uso anónimas
                </div>
                <p className="text-[12.5px] text-[#486581] mt-0.5">
                  Ayuda a mejorar la versión web registrando uso básico sin datos personales ni financieros.
                </p>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={analyticsEnabled}
                aria-label="Compartir estadísticas de uso anónimas"
                onClick={() => {
                  const next = !analyticsEnabled;
                  setAnalyticsEnabled(next);
                  setAnalyticsEnabledPref(next);
                }}
                className="w-12 h-11 flex items-center justify-center cursor-pointer shrink-0"
              >
                <span
                  className={`w-12 h-7 rounded-full transition-colors p-0.5 flex items-center ${
                    analyticsEnabled ? 'bg-[#059669]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`block w-6 h-6 rounded-full bg-white shadow transition-transform ${
                      analyticsEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </span>
              </button>
            </div>
          </section>

          {/* PWA install prompt (auto-hidden when already installed) */}
          <PWAInstallButton />

          {/* Discreet legal notice */}
          <p className="text-center text-[11.5px] text-[#627D98] px-4 pt-2 pb-4 leading-[17px]">
            Control Pickers es una herramienta independiente de control financiero personal. No está afiliada, asociada ni respaldada por Zubale, Walmart ni cadenas de supermercados.
          </p>
        </div>
      </main>

      {/* Fixed bottom save bar */}
      {!isKeyboardOpen && (
        <footer
          className="fixed bottom-0 left-0 right-0 z-30 bg-white border-t border-[#D9E2EC] shadow-[0_-4px_12px_rgba(16,42,67,0.06)] px-safe pt-3"
          style={{
            paddingBottom: 'calc(0.75rem + env(safe-area-inset-bottom, 0px))',
          }}
        >
          <div className="max-w-[640px] mx-auto">
            <button
              type="button"
              disabled={!isFormValid}
              onClick={() => void handleSaveSettings()}
              className="w-full h-12 rounded-[14px] bg-[#102A43] text-white font-bold text-[14px] flex items-center justify-center gap-2 hover:bg-[#1B3B5A] disabled:opacity-45 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              Guardar cambios
            </button>
          </div>
        </footer>
      )}

      {/* Modals */}
      {showHolidayPicker && (
        <ChileDatePickerModal
          initialDateIso={holidayTargetDate}
          onClose={() => setShowHolidayPicker(false)}
          onSelectDate={(iso) => setHolidayTargetDate(iso)}
        />
      )}

      {bonusModal.open && (
        <BonusEditorDialog
          editingBonus={bonusModal.editing}
          initialScopeType="DAY"
          retentionPercent={tariffConfig.retentionPercent}
          onClose={() => setBonusModal({ open: false, editing: null })}
          onSave={(data) =>
            saveBonus({
              editingBonus: bonusModal.editing,
              targetDateIso: selectedEntryDate,
              ...data,
            })
          }
        />
      )}

      {showExportModal && (
        <ExportOptionsDialog
          selectedWeekMondayIso={selectedWeekMonday}
          onClose={() => setShowExportModal(false)}
          onExport={(format, range) => {
            const todayIso = getChileTodayIso();
            const currentMonday = weekMondayIso(todayIso);
            const filtered = filterDataByExportRange({
              range,
              todayIso,
              currentWeekMondayIso: currentMonday,
              selectedWeekMondayIso: selectedWeekMonday,
              orders,
              bonuses,
              dailyNotesByDate,
            });
            if (format === 'CSV') {
              exportCsvReport({
                rangeLabel: filtered.rangeLabel,
                orders: filtered.orders,
                bonuses: filtered.bonuses,
                dailyNotesByDate,
                fallbackRetentionPercent: tariffConfig.retentionPercent,
              });
            } else {
              exportPdfReport({
                rangeLabel: filtered.rangeLabel,
                orders: filtered.orders,
                bonuses: filtered.bonuses,
                dailyNotesByDate,
                manualHolidays: manualHolidaysByDate,
                fallbackRetentionPercent: tariffConfig.retentionPercent,
              });
            }
            showSnackbar(`Reporte ${format} generado`);
          }}
        />
      )}

      {pendingRestoreBackup && (
        <RestoreConfirmDialog
          backup={pendingRestoreBackup}
          onClose={() => setPendingRestoreBackup(null)}
          onConfirm={() => restoreFromBackup(pendingRestoreBackup)}
        />
      )}

      {pendingScopeTariff && (
        <SkuTariffApplyScopeDialog
          nextConfig={pendingScopeTariff}
          onClose={() => setPendingScopeTariff(null)}
          onSelectScope={async (recalc) => {
            await saveTariffConfigChanges(pendingScopeTariff, recalc);
            setPendingScopeTariff(null);
            onBack();
          }}
        />
      )}

      {syncState.phase === 'AWAITING_CONFIRMATION' && syncState.pendingConflict && (
        <SyncConflictConfirmDialog
          summary={syncState.pendingConflict}
          onCancel={cancelPendingMerge}
          onConfirm={confirmPendingMerge}
        />
      )}
    </div>
  );
};
