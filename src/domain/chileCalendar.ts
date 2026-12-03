import type { ManualHolidayEntity, PaymentPeriodType } from '../types/models';

export const CHILE_TIMEZONE = 'America/Santiago';

const SHORT_MONTHS = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

const WEEKDAYS_FULL = [
  'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo',
];

const WEEKDAYS_SHORT = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];

const WEEKDAYS_CAP_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

export interface DateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export interface ChileNowParts extends DateParts {
  hour: number;
  minute: number;
  second: number;
  dateIso: string;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function toDateIso(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseDateIso(dateIso: string): DateParts {
  const [y, m, d] = dateIso.split('-').map((v) => parseInt(v, 10));
  return {
    year: Number.isFinite(y) ? y : 2026,
    month: Number.isFinite(m) ? m : 1,
    day: Number.isFinite(d) ? d : 1,
  };
}

/**
 * Sakamoto algorithm returning ISO day of week: 1 = Monday .. 7 = Sunday
 */
export function dayOfWeekIso(dateIso: string): number {
  const { year: y0, month: m, day: d } = parseDateIso(dateIso);
  const t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
  const y = m < 3 ? y0 - 1 : y0;
  const sun0 = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + t[m - 1] + d) % 7;
  return sun0 === 0 ? 7 : sun0;
}

export function addDaysIso(dateIso: string, days: number): string {
  const { year, month, day } = parseDateIso(dateIso);
  const utc = Date.UTC(year, month - 1, day + days);
  const dt = new Date(utc);
  return toDateIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function weekMondayIso(dateIso: string): string {
  const dow = dayOfWeekIso(dateIso);
  return addDaysIso(dateIso, -(dow - 1));
}

export function weekSundayIso(mondayIso: string): string {
  return addDaysIso(mondayIso, 6);
}

export function getChileNowParts(nowMs: number = Date.now()): ChileNowParts {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: CHILE_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = dtf.formatToParts(new Date(nowMs));
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const year = parseInt(map.year, 10);
  const month = parseInt(map.month, 10);
  const day = parseInt(map.day, 10);
  let hour = parseInt(map.hour, 10);
  if (hour === 24) hour = 0;
  const minute = parseInt(map.minute, 10);
  const second = parseInt(map.second, 10);

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dateIso: toDateIso(year, month, day),
  };
}

export function getChileTodayIso(): string {
  return getChileNowParts().dateIso;
}

export function formatChileTime12h(timestampMillis: number): string {
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: CHILE_TIMEZONE,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(timestampMillis));
}

export function getChileHourMinute(timestampMillis: number): { hour: number; minute: number } {
  const parts = getChileNowParts(timestampMillis);
  return { hour: parts.hour, minute: parts.minute };
}

/**
 * Computes exact UTC epoch millis for a given Chile local dateIso + hour + minute
 */
export function buildChileTimestamp(dateIso: string, hour: number, minute: number): number {
  const { year, month, day } = parseDateIso(dateIso);
  // Start with UTC guess and adjust by Chile offset at that instant
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const chileAtGuess = getChileNowParts(guessUtc);
  const guessShownUtc = Date.UTC(
    chileAtGuess.year,
    chileAtGuess.month - 1,
    chileAtGuess.day,
    chileAtGuess.hour,
    chileAtGuess.minute,
    0,
    0
  );
  const offsetMs = guessShownUtc - guessUtc;
  let adjusted = guessUtc - offsetMs;

  // Second pass handles DST boundaries accurately
  const verify = getChileNowParts(adjusted);
  const verifyShownUtc = Date.UTC(
    verify.year,
    verify.month - 1,
    verify.day,
    verify.hour,
    verify.minute,
    0,
    0
  );
  const targetShownUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  if (verifyShownUtc !== targetShownUtc) {
    adjusted += targetShownUtc - verifyShownUtc;
  }
  return adjusted;
}

export function msUntilChileNextMidnight(nowMs: number = Date.now()): number {
  const today = getChileNowParts(nowMs);
  const tomorrowIso = addDaysIso(today.dateIso, 1);
  const midnightMs = buildChileTimestamp(tomorrowIso, 0, 0) + 100;
  return Math.max(1000, midnightMs - nowMs);
}

/**
 * Meeus/Jones/Butcher Gregorian Easter algorithm
 */
function getEasterSundayIso(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toDateIso(year, month, day);
}

function applyLaw19668Transfer(dateIso: string): string {
  const dow = dayOfWeekIso(dateIso);
  switch (dow) {
    case 2: // Tuesday -> Monday (-1)
      return addDaysIso(dateIso, -1);
    case 3: // Wednesday -> Monday (-2)
      return addDaysIso(dateIso, -2);
    case 4: // Thursday -> Monday (-3)
      return addDaysIso(dateIso, -3);
    case 5: // Friday -> next Monday (+3)
      return addDaysIso(dateIso, 3);
    default:
      return dateIso;
  }
}

const holidayYearCache = new Map<number, Map<string, string>>();

export function getOfficialChileHolidaysForYear(year: number): Map<string, string> {
  const cached = holidayYearCache.get(year);
  if (cached) return cached;

  const map = new Map<string, string>();
  const add = (iso: string, name: string) => {
    map.set(iso, name);
  };

  // Fixed holidays
  add(toDateIso(year, 1, 1), 'Año Nuevo');
  add(toDateIso(year, 5, 1), 'Día Nacional del Trabajo');
  add(toDateIso(year, 5, 21), 'Día de las Glorias Navales');
  add(toDateIso(year, 7, 16), 'Virgen del Carmen');
  add(toDateIso(year, 8, 15), 'Asunción de la Virgen');
  add(toDateIso(year, 9, 18), 'Independencia Nacional');
  add(toDateIso(year, 9, 19), 'Glorias del Ejército');
  add(toDateIso(year, 10, 31), 'Día de las Iglesias Evangélicas y Protestantes');
  add(toDateIso(year, 11, 1), 'Día de Todos los Santos');
  add(toDateIso(year, 12, 8), 'Inmaculada Concepción');
  add(toDateIso(year, 12, 25), 'Navidad');

  // Semana Santa
  const easterIso = getEasterSundayIso(year);
  add(addDaysIso(easterIso, -2), 'Viernes Santo');
  add(addDaysIso(easterIso, -1), 'Sábado Santo');

  // Winter solstice: Día Nacional de los Pueblos Indígenas
  const solsticeDay = year === 2024 || year === 2025 || year === 2028 ? 20 : 21;
  add(toDateIso(year, 6, solsticeDay), 'Día Nacional de los Pueblos Indígenas');

  // Ley 19.668 transfers
  add(applyLaw19668Transfer(toDateIso(year, 6, 29)), 'San Pedro y San Pablo');
  add(applyLaw19668Transfer(toDateIso(year, 10, 12)), 'Encuentro de Dos Mundos');

  // Ley 20.983 Fiestas Patrias additional holiday
  const sep18Dow = dayOfWeekIso(toDateIso(year, 9, 18));
  if (sep18Dow === 2) {
    add(toDateIso(year, 9, 17), 'Feriado Fiestas Patrias');
  } else if (sep18Dow === 3) {
    add(toDateIso(year, 9, 20), 'Feriado Fiestas Patrias');
  } else if (sep18Dow === 6) {
    add(toDateIso(year, 9, 17), 'Feriado Fiestas Patrias');
  }

  holidayYearCache.set(year, map);
  return map;
}

export interface DateTariffInfo {
  officialHolidayName: string | null;
  manualHoliday: ManualHolidayEntity | null;
  holidayName: string | null;
  isWeekend: boolean;
  usesHolidayWeekendTariff: boolean;
}

export function resolveDateTariffInfo(
  dateIso: string,
  manualHolidaysByDate: Map<string, ManualHolidayEntity> | Record<string, ManualHolidayEntity>
): DateTariffInfo {
  const { year } = parseDateIso(dateIso);
  const officialMap = getOfficialChileHolidaysForYear(year);
  const officialHolidayName = officialMap.get(dateIso) ?? null;

  const manual =
    manualHolidaysByDate instanceof Map
      ? manualHolidaysByDate.get(dateIso) ?? null
      : manualHolidaysByDate[dateIso] ?? null;

  const hasManualHoliday = Boolean(manual && manual.isHoliday);
  const dow = dayOfWeekIso(dateIso);
  const isWeekend = dow === 6 || dow === 7;

  let holidayName: string | null = null;
  if (officialHolidayName) {
    holidayName = officialHolidayName;
  } else if (hasManualHoliday) {
    holidayName = manual?.label?.trim() || 'Festivo manual';
  }

  return {
    officialHolidayName,
    manualHoliday: manual,
    holidayName,
    isWeekend,
    usesHolidayWeekendTariff: isWeekend || Boolean(officialHolidayName) || hasManualHoliday,
  };
}

export function formatHeaderLiveLabel(now: ChileNowParts): string {
  const dow = dayOfWeekIso(now.dateIso);
  const dayName = WEEKDAYS_FULL[dow - 1].toUpperCase();
  const monthShort = SHORT_MONTHS[now.month - 1].toUpperCase();
  return `TARIFAS ACTIVAS · ${dayName} ${now.day} ${monthShort} · ${pad2(now.hour)}:${pad2(now.minute)} HRS`;
}

export function formatShortChipDate(dateIso: string): string {
  const { month, day } = parseDateIso(dateIso);
  const dow = dayOfWeekIso(dateIso);
  return `${WEEKDAYS_SHORT[dow - 1]} ${day} ${SHORT_MONTHS[month - 1]}`;
}

export function formatDayMonthShort(dateIso: string): string {
  const { month, day } = parseDateIso(dateIso);
  return `${day} ${SHORT_MONTHS[month - 1]}`;
}

export function formatWeekRangeLabel(mondayIso: string): string {
  const sundayIso = weekSundayIso(mondayIso);
  return `${formatDayMonthShort(mondayIso)} – ${formatDayMonthShort(sundayIso)}`;
}

export function formatDayFullDate(dateIso: string): string {
  const { year, month, day } = parseDateIso(dateIso);
  const dow = dayOfWeekIso(dateIso);
  return `${WEEKDAYS_FULL[dow - 1]} ${pad2(day)}/${pad2(month)}/${year}`;
}

export function formatDayWeekdayAndShort(dateIso: string): string {
  const { month, day } = parseDateIso(dateIso);
  const dow = dayOfWeekIso(dateIso);
  return `${WEEKDAYS_FULL[dow - 1]} ${day} ${SHORT_MONTHS[month - 1]}`;
}

export function formatWeekdayShortCap(dayOfWeekIsoNum: number): string {
  return WEEKDAYS_CAP_SHORT[(dayOfWeekIsoNum - 1) % 7] ?? 'Lun';
}

export function formatDateTimeMillisEsCl(millis: number): string {
  return new Intl.DateTimeFormat('es-CL', {
    timeZone: CHILE_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(millis));
}

export function getPaymentPeriodBounds(
  referenceDateIso: string,
  periodType: PaymentPeriodType
): { startIso: string; endIso: string; subtitle: string } {
  const { year, month, day } = parseDateIso(referenceDateIso);
  const monthShort = SHORT_MONTHS[month - 1];

  if (periodType === 'WEEKLY_MONDAY') {
    const startIso = weekMondayIso(referenceDateIso);
    const endIso = weekSundayIso(startIso);
    return {
      startIso,
      endIso,
      subtitle: `Semanal: ${formatDayMonthShort(startIso)} – ${formatDayMonthShort(endIso)}`,
    };
  }

  if (periodType === 'BIWEEKLY_1_15_16_END') {
    if (day <= 15) {
      const startIso = toDateIso(year, month, 1);
      const endIso = toDateIso(year, month, 15);
      return {
        startIso,
        endIso,
        subtitle: `Ciclo activo: 1 ${monthShort} – 15 ${monthShort}`,
      };
    } else {
      const lastDay = daysInMonth(year, month);
      const startIso = toDateIso(year, month, 16);
      const endIso = toDateIso(year, month, lastDay);
      return {
        startIso,
        endIso,
        subtitle: `Ciclo activo: 16 ${monthShort} – ${lastDay} ${monthShort}`,
      };
    }
  }

  // MONTHLY_1
  const lastDay = daysInMonth(year, month);
  const startIso = toDateIso(year, month, 1);
  const endIso = toDateIso(year, month, lastDay);
  return {
    startIso,
    endIso,
    subtitle: `Ciclo mensual: 1 ${monthShort} – ${lastDay} ${monthShort}`,
  };
}

export function getPaymentPeriodShortLabel(periodType: PaymentPeriodType): string {
  switch (periodType) {
    case 'WEEKLY_MONDAY':
      return 'Semanal (Lunes–Domingo)';
    case 'BIWEEKLY_1_15_16_END':
      return 'Ciclos 1–15 / 16–fin';
    case 'MONTHLY_1':
      return 'Mensual (día 1–fin)';
  }
}

export function getPaymentPeriodFullTitle(periodType: PaymentPeriodType): string {
  switch (periodType) {
    case 'WEEKLY_MONDAY':
      return 'Semanal (desde el lunes)';
    case 'BIWEEKLY_1_15_16_END':
      return 'Ciclos 1–15 y 16–fin de mes';
    case 'MONTHLY_1':
      return 'Mensual (desde el 1)';
  }
}

export function lastCompletedCycleBounds(
  todayIso: string,
  periodType: PaymentPeriodType
): { startIso: string; endIso: string; subtitle: string } {
  const current = getPaymentPeriodBounds(todayIso, periodType);
  const prevRef = addDaysIso(current.startIso, -1);
  return getPaymentPeriodBounds(prevRef, periodType);
}

export function previousCycleBounds(
  startIso: string,
  periodType: PaymentPeriodType
): { startIso: string; endIso: string; subtitle: string } {
  return getPaymentPeriodBounds(addDaysIso(startIso, -1), periodType);
}

export function nextCycleBounds(
  endIso: string,
  periodType: PaymentPeriodType
): { startIso: string; endIso: string; subtitle: string } {
  return getPaymentPeriodBounds(addDaysIso(endIso, 1), periodType);
}

export function formatPaymentCycleRangeLabel(startIso: string, endIso: string): string {
  const s = parseDateIso(startIso);
  const e = parseDateIso(endIso);
  const sMonth = SHORT_MONTHS[s.month - 1];
  const eMonth = SHORT_MONTHS[e.month - 1];
  if (s.year === e.year) {
    return `${pad2(s.day)} ${sMonth} – ${pad2(e.day)} ${eMonth}`;
  }
  return `${pad2(s.day)} ${sMonth} ${s.year} – ${pad2(e.day)} ${eMonth} ${e.year}`;
}
