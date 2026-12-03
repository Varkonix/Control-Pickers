import type {
  BonusEntity,
  DailyNoteEntity,
  DaySummary,
  ManualHolidayEntity,
  OrderEntity,
  PaymentCycleSummary,
  ShiftAverageStat,
  ShiftType,
  StatsOverview,
  TariffConfig,
  WeekSummary,
  WeekdayAverageStat,
} from '../types/models';
import {
  addDaysIso,
  dayOfWeekIso,
  formatWeekdayShortCap,
  getPaymentPeriodBounds,
  resolveDateTariffInfo,
  weekMondayIso,
  weekSundayIso,
} from './chileCalendar';

export function formatClp(amount: number): string {
  const rounded = Math.round(amount);
  const abs = Math.abs(rounded);
  const formatted = new Intl.NumberFormat('es-CL', {
    maximumFractionDigits: 0,
  }).format(abs);
  return rounded < 0 ? `-$${formatted}` : `$${formatted}`;
}

export function formatPercent(percent: number): string {
  const rounded = Math.round(percent * 100) / 100;
  let str = rounded.toFixed(2).replace('.', ',');
  str = str.replace(/0+$/, '').replace(/,$/, '');
  return `${str}%`;
}

export function parseRetentionInput(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (!normalized) return null;
  const num = Number(normalized);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return num;
}

export function calculateOrderValues(params: {
  skuCount: number;
  isHolidayOrWeekend: boolean;
  weekdayBaseClp: number;
  weekendHolidayBaseClp: number;
  skuValueClp: number;
  minSkuCount: number;
  retentionPercent: number;
}): {
  appliedBaseClp: number;
  payableSkus: number;
  skuExtraClp: number;
  grossClp: number;
  estimatedRetentionClp: number;
  estimatedNetClp: number;
} {
  const minSku = Math.max(1, Math.floor(params.minSkuCount));
  const appliedBaseClp = params.isHolidayOrWeekend
    ? Math.max(0, Math.round(params.weekendHolidayBaseClp))
    : Math.max(0, Math.round(params.weekdayBaseClp));
  const payableSkus = Math.max(0, params.skuCount - (minSku - 1));
  const skuExtraClp = payableSkus * Math.max(0, Math.round(params.skuValueClp));
  const grossClp = appliedBaseClp + skuExtraClp;
  const estimatedRetentionClp = Math.round(grossClp * (params.retentionPercent / 100.0));
  const estimatedNetClp = grossClp - estimatedRetentionClp;

  return {
    appliedBaseClp,
    payableSkus,
    skuExtraClp,
    grossClp,
    estimatedRetentionClp,
    estimatedNetClp,
  };
}

export function recalculateOrderEntity(
  order: OrderEntity,
  config: TariffConfig,
  manualHolidays: Map<string, ManualHolidayEntity>
): OrderEntity {
  const tariffInfo = resolveDateTariffInfo(order.dateIso, manualHolidays);
  const calc = calculateOrderValues({
    skuCount: order.skuCount,
    isHolidayOrWeekend: tariffInfo.usesHolidayWeekendTariff,
    weekdayBaseClp: config.weekdayBaseClp,
    weekendHolidayBaseClp: config.weekendHolidayBaseClp,
    skuValueClp: config.skuValueClp,
    minSkuCount: config.minSkuCount,
    retentionPercent: config.retentionPercent,
  });

  return {
    ...order,
    appliedBaseClp: calc.appliedBaseClp,
    appliedSkuValueClp: config.skuValueClp,
    appliedMinSku: Math.max(1, config.minSkuCount),
    appliedRetentionPercent: config.retentionPercent,
    isHolidayOrWeekend: tariffInfo.usesHolidayWeekendTariff,
    grossClp: calc.grossClp,
    estimatedRetentionClp: calc.estimatedRetentionClp,
    estimatedNetClp: calc.estimatedNetClp,
    updatedAtMillis: Date.now(),
  };
}

export function calculateRetention(
  orders: OrderEntity[],
  grossBonuses: number,
  fallbackRetentionPercent: number
): { retentionClp: number; effectivePercent: number } {
  const ordersGross = orders.reduce((acc, o) => acc + o.grossClp, 0);
  const taxableGross = ordersGross + grossBonuses;

  if (orders.length === 0) {
    return {
      retentionClp: Math.round(grossBonuses * (fallbackRetentionPercent / 100.0)),
      effectivePercent: fallbackRetentionPercent,
    };
  }

  const firstPct = orders[0].appliedRetentionPercent;
  const allSame = orders.every((o) => Math.abs(o.appliedRetentionPercent - firstPct) < 0.0001);

  if (allSame) {
    return {
      retentionClp: Math.round(taxableGross * (firstPct / 100.0)),
      effectivePercent: firstPct,
    };
  }

  // Multiple historical retention rates: group order gross by appliedRetentionPercent,
  // add grossBonuses to the chronologically latest order's retention group.
  let latestOrder = orders[0];
  for (const o of orders) {
    if (
      o.dateIso > latestOrder.dateIso ||
      (o.dateIso === latestOrder.dateIso &&
        (o.timestampMillis > latestOrder.timestampMillis ||
          (o.timestampMillis === latestOrder.timestampMillis && o.id > latestOrder.id)))
    ) {
      latestOrder = o;
    }
  }

  const groups = new Map<number, number>();
  for (const o of orders) {
    const pct = o.appliedRetentionPercent;
    groups.set(pct, (groups.get(pct) ?? 0) + o.grossClp);
  }
  const latestPct = latestOrder.appliedRetentionPercent;
  groups.set(latestPct, (groups.get(latestPct) ?? 0) + grossBonuses);

  let totalRetention = 0;
  for (const [pct, groupGross] of groups.entries()) {
    totalRetention += Math.round(groupGross * (pct / 100.0));
  }

  const effectivePercent =
    taxableGross === 0 ? latestPct : (totalRetention * 100.0) / taxableGross;

  return {
    retentionClp: totalRetention,
    effectivePercent,
  };
}

export function sortOrdersChronologically(orders: OrderEntity[]): OrderEntity[] {
  return [...orders].sort((a, b) => {
    if (a.dateIso !== b.dateIso) return a.dateIso.localeCompare(b.dateIso);
    if (a.timestampMillis !== b.timestampMillis) return a.timestampMillis - b.timestampMillis;
    return a.id - b.id;
  });
}

export function buildDaySummary(params: {
  dateIso: string;
  orders: OrderEntity[];
  dayBonuses: BonusEntity[];
  dailyNote: DailyNoteEntity | null;
  manualHolidays: Map<string, ManualHolidayEntity>;
  fallbackRetentionPercent: number;
}): DaySummary {
  const sortedOrders = sortOrdersChronologically(params.orders);
  const tariffInfo = resolveDateTariffInfo(params.dateIso, params.manualHolidays);

  const totalSkus = sortedOrders.reduce((acc, o) => acc + o.skuCount, 0);
  const ordersGrossClp = sortedOrders.reduce((acc, o) => acc + o.grossClp, 0);
  const grossBonusesClp = params.dayBonuses
    .filter((b) => b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const directNetBonusesClp = params.dayBonuses
    .filter((b) => !b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const totalBonusesClp = grossBonusesClp + directNetBonusesClp;
  const taxableGross = ordersGrossClp + grossBonusesClp;

  const { retentionClp, effectivePercent } = calculateRetention(
    sortedOrders,
    grossBonusesClp,
    params.fallbackRetentionPercent
  );

  const totalGrossClp = taxableGross + directNetBonusesClp;
  const totalNetClp = taxableGross - retentionClp + directNetBonusesClp;
  const avgNetPerOrderClp =
    sortedOrders.length > 0 ? Math.round(totalNetClp / sortedOrders.length) : 0;

  return {
    dateIso: params.dateIso,
    orders: sortedOrders,
    dayBonuses: params.dayBonuses,
    dailyNote: params.dailyNote,
    holidayName: tariffInfo.holidayName,
    isHolidayOrWeekend: tariffInfo.usesHolidayWeekendTariff,
    orderCount: sortedOrders.length,
    totalSkus,
    ordersGrossClp,
    grossBonusesClp,
    directNetBonusesClp,
    totalBonusesClp,
    totalGrossClp,
    retentionClp,
    retentionPercentUsed: effectivePercent,
    totalNetClp,
    avgNetPerOrderClp,
  };
}

export function buildWeekSummary(params: {
  mondayIso: string;
  todayIso: string;
  orders: OrderEntity[];
  bonuses: BonusEntity[];
  dailyNotesByDate: Map<string, DailyNoteEntity>;
  manualHolidays: Map<string, ManualHolidayEntity>;
  fallbackRetentionPercent: number;
}): WeekSummary {
  const sundayIso = weekSundayIso(params.mondayIso);
  const days: DaySummary[] = [];
  const weekOrders: OrderEntity[] = [];
  const dayBonusesAll: BonusEntity[] = [];

  for (let i = 0; i < 7; i++) {
    const dateIso = addDaysIso(params.mondayIso, i);
    const dayOrders = params.orders.filter((o) => o.dateIso === dateIso);
    const dayBonuses = params.bonuses.filter(
      (b) => b.scopeType === 'DAY' && b.targetKey === dateIso
    );
    const dailyNote = params.dailyNotesByDate.get(dateIso) ?? null;

    weekOrders.push(...dayOrders);
    dayBonusesAll.push(...dayBonuses);

    days.push(
      buildDaySummary({
        dateIso,
        orders: dayOrders,
        dayBonuses,
        dailyNote,
        manualHolidays: params.manualHolidays,
        fallbackRetentionPercent: params.fallbackRetentionPercent,
      })
    );
  }

  const weekBonuses = params.bonuses.filter(
    (b) => b.scopeType === 'WEEK' && b.targetKey === params.mondayIso
  );
  const allBonuses = [...dayBonusesAll, ...weekBonuses];

  const ordersGrossClp = weekOrders.reduce((acc, o) => acc + o.grossClp, 0);
  const grossBonusesClp = allBonuses
    .filter((b) => b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const directNetBonusesClp = allBonuses
    .filter((b) => !b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const totalBonusesClp = grossBonusesClp + directNetBonusesClp;
  const taxableGross = ordersGrossClp + grossBonusesClp;

  const { retentionClp, effectivePercent } = calculateRetention(
    weekOrders,
    grossBonusesClp,
    params.fallbackRetentionPercent
  );

  const totalGrossClp = taxableGross + directNetBonusesClp;
  const totalNetClp = taxableGross - retentionClp + directNetBonusesClp;

  const workedDaysCount = days.filter(
    (d) => d.orderCount > 0 || d.totalBonusesClp > 0
  ).length;
  const totalSkus = weekOrders.reduce((acc, o) => acc + o.skuCount, 0);
  const avgNetPerWorkedDayClp =
    workedDaysCount > 0 ? Math.round(totalNetClp / workedDaysCount) : 0;

  const currentMonday = weekMondayIso(params.todayIso);
  let progressDaysElapsed = 0;
  if (params.mondayIso < currentMonday) {
    progressDaysElapsed = 7;
  } else if (params.mondayIso > currentMonday) {
    progressDaysElapsed = 0;
  } else {
    progressDaysElapsed = dayOfWeekIso(params.todayIso);
  }

  return {
    mondayIso: params.mondayIso,
    sundayIso,
    days,
    weekBonuses,
    allBonuses,
    orderCount: weekOrders.length,
    totalSkus,
    workedDaysCount,
    ordersGrossClp,
    totalBonusesClp,
    totalGrossClp,
    retentionClp,
    retentionPercentUsed: effectivePercent,
    totalNetClp,
    avgNetPerWorkedDayClp,
    progressDaysElapsed,
  };
}

export function buildPaymentCycleSummary(params: {
  referenceDateIso: string;
  config: TariffConfig;
  orders: OrderEntity[];
  bonuses: BonusEntity[];
}): PaymentCycleSummary {
  const { startIso, endIso, subtitle } = getPaymentPeriodBounds(
    params.referenceDateIso,
    params.config.paymentPeriodType
  );

  const cycleOrders = params.orders.filter(
    (o) => o.dateIso >= startIso && o.dateIso <= endIso
  );
  const cycleDayBonuses = params.bonuses.filter(
    (b) => b.scopeType === 'DAY' && b.targetKey >= startIso && b.targetKey <= endIso
  );
  const cycleWeekBonuses = params.bonuses.filter(
    (b) => b.scopeType === 'WEEK' && b.targetKey >= startIso && b.targetKey <= endIso
  );
  const allBonuses = [...cycleDayBonuses, ...cycleWeekBonuses];

  const workedDateSet = new Set<string>();
  for (const o of cycleOrders) workedDateSet.add(o.dateIso);
  for (const b of cycleDayBonuses) workedDateSet.add(b.targetKey);
  const workedDaysCount = workedDateSet.size;

  const ordersGrossClp = cycleOrders.reduce((acc, o) => acc + o.grossClp, 0);
  const grossBonusesClp = allBonuses
    .filter((b) => b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const directNetBonusesClp = allBonuses
    .filter((b) => !b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const totalBonusesClp = grossBonusesClp + directNetBonusesClp;
  const taxableGross = ordersGrossClp + grossBonusesClp;

  const { retentionClp, effectivePercent } = calculateRetention(
    cycleOrders,
    grossBonusesClp,
    params.config.retentionPercent
  );

  const grossClp = taxableGross + directNetBonusesClp;
  const netClp = taxableGross - retentionClp + directNetBonusesClp;
  const totalSkus = cycleOrders.reduce((acc, o) => acc + o.skuCount, 0);

  return {
    periodType: params.config.paymentPeriodType,
    startIso,
    endIso,
    subtitle,
    orderCount: cycleOrders.length,
    totalSkus,
    workedDaysCount,
    ordersGrossClp,
    grossBonusesClp,
    directNetBonusesClp,
    totalBonusesClp,
    grossClp,
    retentionClp,
    retentionPercentUsed: effectivePercent,
    netClp,
    avgNetPerWorkedDayClp:
      workedDaysCount > 0 ? Math.round(netClp / workedDaysCount) : 0,
    avgNetPerOrderClp:
      cycleOrders.length > 0 ? Math.round(netClp / cycleOrders.length) : 0,
  };
}

export function buildStatsOverview(params: {
  allDaySummaries: DaySummary[];
  orders: OrderEntity[];
  fallbackRetentionPercent: number;
}): StatsOverview {
  // 1. Weekday averages (only days with orderCount > 0)
  const weekdayAverages: WeekdayAverageStat[] = [];
  for (let dow = 1; dow <= 7; dow++) {
    const matchingDays = params.allDaySummaries.filter(
      (d) => d.orderCount > 0 && dayOfWeekIso(d.dateIso) === dow
    );
    const avgNetClp =
      matchingDays.length > 0
        ? Math.round(
            matchingDays.reduce((acc, d) => acc + d.totalNetClp, 0) / matchingDays.length
          )
        : null;
    weekdayAverages.push({
      dayOfWeekIso: dow,
      shortLabel: formatWeekdayShortCap(dow),
      workedDays: matchingDays.length,
      avgNetClp,
    });
  }

  // 2. Shift averages (AM, PM, FULL) - excludes bonuses & orders without shift
  const shifts: ShiftType[] = ['AM', 'PM', 'FULL'];
  const shiftAverages: ShiftAverageStat[] = shifts.map((shift) => {
    const shiftOrders = params.orders.filter((o) => o.shift === shift);
    if (shiftOrders.length === 0) {
      return { shift, orderCount: 0, workedDays: 0, avgNetPerDayClp: null };
    }
    const byDate = new Map<string, OrderEntity[]>();
    for (const o of shiftOrders) {
      const list = byDate.get(o.dateIso) ?? [];
      list.push(o);
      byDate.set(o.dateIso, list);
    }
    let totalDayNets = 0;
    for (const dayOrders of byDate.values()) {
      const gross = dayOrders.reduce((acc, o) => acc + o.grossClp, 0);
      const { retentionClp } = calculateRetention(
        dayOrders,
        0,
        params.fallbackRetentionPercent
      );
      totalDayNets += gross - retentionClp;
    }
    const workedDays = byDate.size;
    return {
      shift,
      orderCount: shiftOrders.length,
      workedDays,
      avgNetPerDayClp: Math.round(totalDayNets / workedDays),
    };
  });

  // 3. Personal records
  let bestDayRecord: { netClp: number; dateIso: string } | null = null;
  for (const d of params.allDaySummaries) {
    if (d.orderCount > 0 || d.totalBonusesClp > 0) {
      if (!bestDayRecord || d.totalNetClp > bestDayRecord.netClp) {
        bestDayRecord = { netClp: d.totalNetClp, dateIso: d.dateIso };
      }
    }
  }

  let mostOrdersDayRecord: { orderCount: number; dateIso: string } | null = null;
  for (const d of params.allDaySummaries) {
    if (d.orderCount > 0) {
      if (!mostOrdersDayRecord || d.orderCount > mostOrdersDayRecord.orderCount) {
        mostOrdersDayRecord = { orderCount: d.orderCount, dateIso: d.dateIso };
      }
    }
  }

  let highestSkuOrderRecord: { skuCount: number; dateIso: string; orderCode: string } | null =
    null;
  for (const o of params.orders) {
    if (!highestSkuOrderRecord || o.skuCount > highestSkuOrderRecord.skuCount) {
      highestSkuOrderRecord = {
        skuCount: o.skuCount,
        dateIso: o.dateIso,
        orderCode: o.orderCode,
      };
    }
  }

  return {
    weekdayAverages,
    shiftAverages,
    bestDayRecord,
    mostOrdersDayRecord,
    highestSkuOrderRecord,
  };
}
