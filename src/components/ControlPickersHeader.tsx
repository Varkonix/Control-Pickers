import React, { useState } from 'react';
import { Calendar, Settings } from 'lucide-react';
import { formatClp, formatPercent } from '../domain/calculations';
import {
  formatHeaderLiveLabel,
  formatShortChipDate,
  resolveDateTariffInfo,
} from '../domain/chileCalendar';
import { useAppState } from '../state/AppStateContext';

const APP_ICON_PATH = './src/assets/images/control_pickers_icon_1795979125879.jpg';

export const ControlPickersHeader: React.FC<{
  onOpenSettings: () => void;
}> = ({ onOpenSettings }) => {
  const {
    liveNow,
    liveDate,
    selectedEntryDate,
    resetToToday,
    tariffConfig,
    manualHolidaysByDate,
  } = useAppState();

  const [imgFailed, setImgFailed] = useState(false);

  const tariffInfo = resolveDateTariffInfo(selectedEntryDate, manualHolidaysByDate);
  const activeBaseClp = tariffInfo.usesHolidayWeekendTariff
    ? tariffConfig.weekendHolidayBaseClp
    : tariffConfig.weekdayBaseClp;

  const leftCardLabel = tariffInfo.holidayName
    ? 'Festivo'
    : tariffInfo.isWeekend
      ? 'Sáb / Dom / Fest.'
      : 'Lunes a Viernes';

  const skuLabel =
    tariffConfig.minSkuCount <= 1 ? 'Por SKU' : `SKU (${tariffConfig.minSkuCount}+)`;

  return (
    <header className="w-full shrink-0">
      {/* Upper dark gradient band — extends to top edge behind Dynamic Island / notch */}
      <div
        className="w-full pb-10 text-white"
        style={{
          background: 'linear-gradient(180deg, #0B1F33 0%, #102A43 100%)',
          paddingTop: 'calc(1rem + env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(1rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(1rem, env(safe-area-inset-right, 0px))',
        }}
      >
        <div className="max-w-[640px] mx-auto flex items-center justify-between gap-3">
          {/* Left: App Icon + Title + Badge + Subtitle */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-[12px] bg-[#04513F] border border-white/15 overflow-hidden shrink-0 flex items-center justify-center shadow-sm">
              {!imgFailed ? (
                <img
                  src={APP_ICON_PATH}
                  alt="Logotipo Control Pickers"
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span className="font-display font-bold text-sm text-white">CP</span>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display font-bold text-[19px] leading-[24px] tracking-tight text-white truncate">
                  Control Pickers
                </h1>
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold tracking-[0.6px] uppercase bg-[#1B3B5A] text-[#FCD34D] border border-[#FCD34D]/60 shrink-0">
                  PICKER
                </span>
              </div>
              <p className="text-[12px] font-medium text-[#CBD5E1] mt-0.5 tabular-nums truncate">
                Control líquido · Ret. {formatPercent(tariffConfig.retentionPercent)}
              </p>
            </div>
          </div>

          {/* Right: Settings gear */}
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Configuración"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 active:scale-95 transition-all flex items-center justify-center text-white shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-[#FCD34D]"
          >
            <Settings className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Overlapping active tariffs card */}
      <div className="px-safe -mt-6 mb-3">
        <div className="max-w-[640px] mx-auto bg-white border border-[#D9E2EC] rounded-[18px] p-3.5 shadow-sm">
          {/* Row 1: Live header label + optional back to today chip */}
          <div className="flex items-center justify-between gap-2 flex-wrap mb-2.5">
            <span className="text-[10.5px] font-bold tracking-[0.5px] uppercase text-[#627D98] tabular-nums">
              {formatHeaderLiveLabel(liveNow)}
            </span>

            {selectedEntryDate !== liveDate && (
              <button
                type="button"
                onClick={resetToToday}
                className="inline-flex items-center gap-1 px-3 min-h-[44px] rounded-full text-[11px] font-semibold bg-[#E6EEF6] text-[#102A43] hover:bg-[#D9E2EC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {formatShortChipDate(selectedEntryDate)} · Volver a hoy
              </button>
            )}
          </div>

          {/* Row 2: Two side-by-side non-interactive cards (1.25 : 0.85) */}
          <div className="grid grid-cols-[1.25fr_0.85fr] gap-2.5">
            <div
              className={`rounded-[12px] px-3 py-2.5 flex items-center justify-between gap-2 border ${
                tariffInfo.usesHolidayWeekendTariff
                  ? 'bg-[#FEF3C7] border-[#F59E0B]/45 text-[#102A43]'
                  : 'bg-[#E4EBF2]/75 border-[#D9E2EC] text-[#102A43]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Calendar
                  className={`w-4 h-4 shrink-0 ${
                    tariffInfo.usesHolidayWeekendTariff ? 'text-[#D97706]' : 'text-[#486581]'
                  }`}
                />
                <span className="text-[12px] font-semibold truncate">{leftCardLabel}</span>
              </div>
              <span className="font-display font-bold text-[15px] tabular-nums shrink-0">
                {formatClp(activeBaseClp)}
              </span>
            </div>

            <div className="rounded-[12px] px-3 py-2.5 bg-[#E4EBF2]/75 border border-[#D9E2EC] text-[#102A43] flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-[#486581] truncate">{skuLabel}</span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="w-px h-4 bg-[#D9E2EC]" aria-hidden="true" />
                <span className="font-display font-bold text-[15px] tabular-nums">
                  {formatClp(tariffConfig.skuValueClp)}
                </span>
              </div>
            </div>
          </div>

          {/* Row 3: Holiday active notice */}
          {tariffInfo.holidayName && (
            <p className="mt-2 text-[12px] font-semibold text-[#D97706]">
              Feriado activo: {tariffInfo.holidayName}
            </p>
          )}
        </div>
      </div>
    </header>
  );
};
