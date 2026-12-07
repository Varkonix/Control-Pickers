import { jsPDF } from 'jspdf';
import {
  buildDaySummary,
  calculateRetention,
  formatClp,
  formatPercent,
  sortOrdersChronologically,
} from '../domain/calculations';
import {
  formatChileTime12h,
  formatDayFullDate,
  getChileNowParts,
  getChileTodayIso,
  weekSundayIso,
} from '../domain/chileCalendar';
import { generateUuid } from '../storage/localDb';
import {
  DEFAULT_TARIFF_CONFIG,
  type BonusEntity,
  type DailyNoteEntity,
  type ManualHolidayEntity,
  type OrderEntity,
  type ReceivedPaymentEntity,
  type SyncTombstoneEntity,
  type TariffConfig,
  type TombstoneEntityType,
  type WalletMovementEntity,
  type WalletMovementType,
  type WithdrawalStatus,
} from '../types/models';

export const CURRENT_BACKUP_VERSION = 2;

export type ExportRangeOption = 'CURRENT_WEEK' | 'SELECTED_WEEK' | 'FULL_HISTORY';

export interface BackupPayloadV1 {
  app: string;
  version: number;
  exportedAtMillis: number;
  tariffConfig: TariffConfig;
  orders: OrderEntity[];
  dailyNotes: DailyNoteEntity[];
  bonuses: BonusEntity[];
  manualHolidays: ManualHolidayEntity[];
  walletMovements: WalletMovementEntity[];
  receivedPayments: ReceivedPaymentEntity[];
  syncTombstones: SyncTombstoneEntity[];
}

function csvCell(text: string): string {
  const sanitized = text.replace(/[\r\n]+/g, ' ').replace(/;/g, ',').replace(/"/g, '""');
  return `"${sanitized}"`;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function filterDataByExportRange(params: {
  range: ExportRangeOption;
  todayIso: string;
  currentWeekMondayIso: string;
  selectedWeekMondayIso: string;
  orders: OrderEntity[];
  bonuses: BonusEntity[];
  dailyNotesByDate: Map<string, DailyNoteEntity>;
}): {
  rangeLabel: string;
  orders: OrderEntity[];
  bonuses: BonusEntity[];
} {
  if (params.range === 'FULL_HISTORY') {
    return {
      rangeLabel: 'Historial completo',
      orders: sortOrdersChronologically(params.orders),
      bonuses: [...params.bonuses],
    };
  }

  const mondayIso =
    params.range === 'CURRENT_WEEK' ? params.currentWeekMondayIso : params.selectedWeekMondayIso;
  const sundayIso = weekSundayIso(mondayIso);

  const orders = sortOrdersChronologically(
    params.orders.filter((o) => o.dateIso >= mondayIso && o.dateIso <= sundayIso)
  );
  const bonuses = params.bonuses.filter(
    (b) =>
      (b.scopeType === 'DAY' && b.targetKey >= mondayIso && b.targetKey <= sundayIso) ||
      (b.scopeType === 'WEEK' && b.targetKey === mondayIso)
  );

  return {
    rangeLabel: `${mondayIso} a ${sundayIso}`,
    orders,
    bonuses,
  };
}

export function exportCsvReport(params: {
  rangeLabel: string;
  orders: OrderEntity[];
  bonuses: BonusEntity[];
  dailyNotesByDate: Map<string, DailyNoteEntity>;
  fallbackRetentionPercent: number;
}): void {
  const ordersGross = params.orders.reduce((acc, o) => acc + o.grossClp, 0);
  const grossBonuses = params.bonuses
    .filter((b) => b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const directNetBonuses = params.bonuses
    .filter((b) => !b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const { retentionClp, effectivePercent } = calculateRetention(
    params.orders,
    grossBonuses,
    params.fallbackRetentionPercent
  );
  const totalGross = ordersGross + grossBonuses + directNetBonuses;
  const totalNet = ordersGross + grossBonuses - retentionClp + directNetBonuses;
  const totalSkus = params.orders.reduce((acc, o) => acc + o.skuCount, 0);

  const lines: string[] = [];
  lines.push('RESUMEN;Rango;Pedidos;SKUs;Bruto CLP;Retencion CLP;Liquido CLP;Tasa Retencion');
  lines.push(
    [
      'TOTAL',
      csvCell(params.rangeLabel),
      params.orders.length,
      totalSkus,
      totalGross,
      retentionClp,
      totalNet,
      csvCell(formatPercent(effectivePercent)),
    ].join(';')
  );
  lines.push('');
  lines.push(
    'Fecha;Hora;N° Pedido Día;Orden / SG;Turno;SKUs;Base Aplicada CLP;Valor SKU CLP;SKU Min;Bruto CLP;Retencion Est. CLP;Liquido Est. CLP;Observacion;Obs. del Dia'
  );

  const dayCounter = new Map<string, number>();
  for (const o of params.orders) {
    const num = (dayCounter.get(o.dateIso) ?? 0) + 1;
    dayCounter.set(o.dateIso, num);
    const dailyNoteText = params.dailyNotesByDate.get(o.dateIso)?.note ?? '';
    lines.push(
      [
        o.dateIso,
        csvCell(formatChileTime12h(o.timestampMillis)),
        num,
        csvCell(o.orderCode),
        csvCell(o.shift ?? ''),
        o.skuCount,
        o.appliedBaseClp,
        o.appliedSkuValueClp,
        o.appliedMinSku,
        o.grossClp,
        o.estimatedRetentionClp,
        o.estimatedNetClp,
        csvCell(o.note),
        csvCell(dailyNoteText),
      ].join(';')
    );
  }

  if (params.bonuses.length > 0) {
    lines.push('');
    lines.push('Bonos Adicionales');
    lines.push('Ambito;Fecha/Semana;Titulo;Monto CLP;Tipo;Nota');
    for (const b of params.bonuses) {
      lines.push(
        [
          b.scopeType === 'WEEK' ? 'Semanal' : 'Diario',
          b.targetKey,
          csvCell(b.title),
          b.amountClp,
          b.isGross ? 'Bruto' : 'Neto directo',
          csvCell(b.note),
        ].join(';')
      );
    }
  }

  const bom = '\uFEFF';
  const blob = new Blob([bom + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, `ControlPickers_${getChileTodayIso()}.csv`);
}

export function exportPdfReport(params: {
  rangeLabel: string;
  orders: OrderEntity[];
  bonuses: BonusEntity[];
  dailyNotesByDate: Map<string, DailyNoteEntity>;
  manualHolidays: Map<string, ManualHolidayEntity>;
  fallbackRetentionPercent: number;
}): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = 595;
  const pageHeight = 842;
  const marginX = 36;
  const contentWidth = pageWidth - marginX * 2;

  const drawHeader = () => {
    doc.setFillColor(0, 77, 64);
    doc.rect(0, 0, pageWidth, 84, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.text('Control Pickers · Reporte Financiero', marginX, 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    doc.text(`Período: ${params.rangeLabel} · Generado: ${getChileTodayIso()}`, marginX, 58);
  };

  drawHeader();
  let y = 104;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 40) {
      doc.addPage();
      drawHeader();
      y = 104;
    }
  };

  // Summary box
  const ordersGross = params.orders.reduce((acc, o) => acc + o.grossClp, 0);
  const grossBonuses = params.bonuses
    .filter((b) => b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const directNetBonuses = params.bonuses
    .filter((b) => !b.isGross)
    .reduce((acc, b) => acc + b.amountClp, 0);
  const { retentionClp, effectivePercent } = calculateRetention(
    params.orders,
    grossBonuses,
    params.fallbackRetentionPercent
  );
  const totalGross = ordersGross + grossBonuses + directNetBonuses;
  const totalNet = ordersGross + grossBonuses - retentionClp + directNetBonuses;
  const totalSkus = params.orders.reduce((acc, o) => acc + o.skuCount, 0);

  doc.setFillColor(240, 244, 248);
  doc.setDrawColor(217, 226, 236);
  doc.roundedRect(marginX, y, contentWidth, 74, 8, 8, 'FD');

  doc.setTextColor(16, 42, 67);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('RESUMEN DEL PERÍODO', marginX + 14, y + 20);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    `Pedidos: ${params.orders.length}   ·   SKUs totales: ${totalSkus}   ·   Bonos: ${formatClp(grossBonuses + directNetBonuses)}`,
    marginX + 14,
    y + 39
  );
  doc.text(
    `Bruto: ${formatClp(totalGross)}   ·   Retención (${formatPercent(effectivePercent)}): -${formatClp(retentionClp)}`,
    marginX + 14,
    y + 56
  );

  doc.setTextColor(5, 150, 105);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(`Líquido: ${formatClp(totalNet)}`, pageWidth - marginX - 14, y + 48, {
    align: 'right',
  });

  y += 94;

  // Group by date
  const dates = Array.from(new Set(params.orders.map((o) => o.dateIso))).sort();
  if (dates.length === 0) {
    doc.setTextColor(98, 125, 152);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.text('Sin pedidos registrados en este rango.', marginX, y + 12);
    y += 30;
  }

  for (const dateIso of dates) {
    const dayOrders = params.orders.filter((o) => o.dateIso === dateIso);
    const dayBonuses = params.bonuses.filter((b) => b.scopeType === 'DAY' && b.targetKey === dateIso);
    const daySummary = buildDaySummary({
      dateIso,
      orders: dayOrders,
      dayBonuses,
      dailyNote: params.dailyNotesByDate.get(dateIso) ?? null,
      manualHolidays: params.manualHolidays,
      fallbackRetentionPercent: params.fallbackRetentionPercent,
    });

    ensureSpace(46);
    doc.setFillColor(230, 238, 246);
    doc.rect(marginX, y, contentWidth, 24, 'F');
    doc.setTextColor(16, 42, 67);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(
      `${formatDayFullDate(dateIso)}${daySummary.holidayName ? ` · ${daySummary.holidayName}` : ''}`,
      marginX + 8,
      y + 16
    );
    doc.setTextColor(5, 150, 105);
    doc.text(
      `Bruto ${formatClp(daySummary.totalGrossClp)} · Líquido ${formatClp(daySummary.totalNetClp)}`,
      pageWidth - marginX - 8,
      y + 16,
      { align: 'right' }
    );
    y += 30;

    dayOrders.forEach((order, idx) => {
      ensureSpace(20);
      doc.setTextColor(16, 42, 67);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      const shiftTxt = order.shift ? ` [${order.shift}]` : '';
      const ordTxt = order.orderCode ? ` · Orden ${order.orderCode}` : '';
      const noteTxt = order.note ? ` · ${order.note.slice(0, 42)}` : '';
      doc.text(
        `#${idx + 1}${shiftTxt} · ${order.skuCount} SKUs · ${formatChileTime12h(order.timestampMillis)}${ordTxt}${noteTxt}`,
        marginX + 8,
        y + 10
      );
      doc.text(
        `${formatClp(order.grossClp)} / ${formatClp(order.estimatedNetClp)} líq.`,
        pageWidth - marginX - 8,
        y + 10,
        { align: 'right' }
      );
      y += 18;
    });

    if (daySummary.dailyNote?.note) {
      ensureSpace(18);
      doc.setTextColor(72, 101, 129);
      doc.setFontSize(8.5);
      doc.text(`Obs. día: ${daySummary.dailyNote.note.slice(0, 95)}`, marginX + 8, y + 9);
      y += 16;
    }

    y += 8;
  }

  if (params.bonuses.length > 0) {
    ensureSpace(44);
    doc.setTextColor(217, 119, 6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('BONOS ADICIONALES REGISTRADOS', marginX, y + 12);
    y += 22;

    for (const b of params.bonuses) {
      ensureSpace(18);
      doc.setTextColor(16, 42, 67);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      const scopeTxt = b.scopeType === 'WEEK' ? `Sem. ${b.targetKey}` : b.targetKey;
      const typeTxt = b.isGross ? 'Bruto' : 'Neto directo';
      doc.text(`${b.title} (${scopeTxt} · ${typeTxt})`, marginX + 8, y + 10);
      doc.text(`+${formatClp(b.amountClp)}`, pageWidth - marginX - 8, y + 10, {
        align: 'right',
      });
      y += 17;
    }
  }

  doc.save(`ControlPickers_${getChileTodayIso()}.pdf`);
}

export function exportJsonBackup(params: {
  tariffConfig: TariffConfig;
  orders: OrderEntity[];
  dailyNotes: DailyNoteEntity[];
  bonuses: BonusEntity[];
  manualHolidays: ManualHolidayEntity[];
  walletMovements: WalletMovementEntity[];
  receivedPayments: ReceivedPaymentEntity[];
  syncTombstones?: SyncTombstoneEntity[];
}): number {
  const now = Date.now();
  const payload: BackupPayloadV1 = {
    app: 'Control Pickers',
    version: CURRENT_BACKUP_VERSION,
    exportedAtMillis: now,
    tariffConfig: {
      weekdayBaseClp: params.tariffConfig.weekdayBaseClp,
      weekendHolidayBaseClp: params.tariffConfig.weekendHolidayBaseClp,
      skuValueClp: params.tariffConfig.skuValueClp,
      minSkuCount: params.tariffConfig.minSkuCount,
      retentionPercent: params.tariffConfig.retentionPercent,
      paymentPeriodType: params.tariffConfig.paymentPeriodType,
      wizardCompleted: params.tariffConfig.wizardCompleted,
      lastBackupMillis: params.tariffConfig.lastBackupMillis ?? null,
      preferGrossProminent: Boolean(params.tariffConfig.preferGrossProminent),
      updatedAtMillis: params.tariffConfig.updatedAtMillis,
    },
    orders: params.orders.map((o) => ({
      id: o.id,
      dateIso: o.dateIso,
      timestampMillis: o.timestampMillis,
      orderCode: o.orderCode,
      skuCount: o.skuCount,
      note: o.note,
      shift: o.shift ?? null,
      appliedBaseClp: o.appliedBaseClp,
      appliedSkuValueClp: o.appliedSkuValueClp,
      appliedMinSku: o.appliedMinSku,
      appliedRetentionPercent: o.appliedRetentionPercent,
      isHolidayOrWeekend: Boolean(o.isHolidayOrWeekend),
      grossClp: o.grossClp,
      estimatedRetentionClp: o.estimatedRetentionClp,
      estimatedNetClp: o.estimatedNetClp,
      syncId: o.syncId,
      updatedAtMillis: o.updatedAtMillis,
    })),
    dailyNotes: params.dailyNotes.map((n) => ({
      dateIso: n.dateIso,
      note: n.note,
      updatedAtMillis: n.updatedAtMillis,
    })),
    bonuses: params.bonuses.map((b) => ({
      id: b.id,
      scopeType: b.scopeType,
      targetKey: b.targetKey,
      title: b.title,
      amountClp: b.amountClp,
      isGross: Boolean(b.isGross),
      note: b.note,
      createdAtMillis: b.createdAtMillis,
      syncId: b.syncId,
      updatedAtMillis: b.updatedAtMillis,
    })),
    manualHolidays: params.manualHolidays.map((h) => ({
      dateIso: h.dateIso,
      isHoliday: Boolean(h.isHoliday),
      label: h.label,
      updatedAtMillis: h.updatedAtMillis,
    })),
    walletMovements: params.walletMovements.map((w) => ({
      id: w.id,
      syncId: w.syncId,
      type: w.type,
      amountClp: w.amountClp,
      timestampMillis: w.timestampMillis,
      linkedPaymentSyncId: w.linkedPaymentSyncId ?? null,
      updatedAtMillis: w.updatedAtMillis,
      discountClp: w.type === 'RETIRO' ? w.discountClp : 0,
      netAmountClp: w.type === 'RETIRO' ? w.netAmountClp : 0,
      withdrawalStatus: w.withdrawalStatus ?? null,
      receivedAmountClp: w.receivedAmountClp ?? null,
      receivedDifferenceClp: w.receivedDifferenceClp ?? null,
      receivedAtMillis: w.receivedAtMillis ?? null,
      deliveryDurationMillis: w.deliveryDurationMillis ?? null,
    })),
    receivedPayments: params.receivedPayments.map((p) => ({
      id: p.id,
      syncId: p.syncId,
      amountClp: p.amountClp,
      timestampMillis: p.timestampMillis,
      dateIso: p.dateIso,
      note: p.note,
      updatedAtMillis: p.updatedAtMillis,
    })),
    syncTombstones: (params.syncTombstones ?? []).map((t) => ({
      entityType: t.entityType,
      syncId: t.syncId,
      deletedAtMillis: t.deletedAtMillis,
    })),
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  downloadBlob(blob, `ControlPickers_Respaldo_${getChileTodayIso()}.json`);
  return now;
}

export function parseAndValidateBackupJson(rawText: string): BackupPayloadV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('El archivo seleccionado no es un JSON válido.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Estructura de respaldo inválida.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'Control Pickers' && !Array.isArray(obj.orders)) {
    throw new Error('El archivo no corresponde a un respaldo válido de Control Pickers.');
  }

  const rawTariff = (obj.tariffConfig ?? {}) as Partial<TariffConfig>;
  const now = Date.now();
  const tariffConfig: TariffConfig = {
    weekdayBaseClp:
      typeof rawTariff.weekdayBaseClp === 'number'
        ? Math.max(0, Math.round(rawTariff.weekdayBaseClp))
        : DEFAULT_TARIFF_CONFIG.weekdayBaseClp,
    weekendHolidayBaseClp:
      typeof rawTariff.weekendHolidayBaseClp === 'number'
        ? Math.max(0, Math.round(rawTariff.weekendHolidayBaseClp))
        : DEFAULT_TARIFF_CONFIG.weekendHolidayBaseClp,
    skuValueClp:
      typeof rawTariff.skuValueClp === 'number'
        ? Math.max(0, Math.round(rawTariff.skuValueClp))
        : DEFAULT_TARIFF_CONFIG.skuValueClp,
    minSkuCount:
      typeof rawTariff.minSkuCount === 'number'
        ? Math.max(1, Math.round(rawTariff.minSkuCount))
        : DEFAULT_TARIFF_CONFIG.minSkuCount,
    retentionPercent:
      typeof rawTariff.retentionPercent === 'number'
        ? Math.min(100, Math.max(0, rawTariff.retentionPercent))
        : DEFAULT_TARIFF_CONFIG.retentionPercent,
    paymentPeriodType:
      rawTariff.paymentPeriodType === 'WEEKLY_MONDAY' ||
      rawTariff.paymentPeriodType === 'BIWEEKLY_1_15_16_END' ||
      rawTariff.paymentPeriodType === 'MONTHLY_1'
        ? rawTariff.paymentPeriodType
        : DEFAULT_TARIFF_CONFIG.paymentPeriodType,
    wizardCompleted: true,
    lastBackupMillis: now,
    preferGrossProminent: Boolean(rawTariff.preferGrossProminent),
    updatedAtMillis: now,
  };

  const orders: OrderEntity[] = Array.isArray(obj.orders)
    ? obj.orders
        .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
        .map((o, idx) => ({
          id: typeof o.id === 'number' && o.id > 0 ? Math.round(o.id) : idx + 1,
          dateIso: typeof o.dateIso === 'string' ? o.dateIso : getChileTodayIso(),
          timestampMillis: typeof o.timestampMillis === 'number' ? o.timestampMillis : now,
          orderCode: typeof o.orderCode === 'string' ? o.orderCode : '',
          skuCount: typeof o.skuCount === 'number' && o.skuCount > 0 ? Math.round(o.skuCount) : 1,
          note: typeof o.note === 'string' ? o.note : '',
          shift: o.shift === 'AM' || o.shift === 'PM' || o.shift === 'FULL' ? o.shift : null,
          appliedBaseClp:
            typeof o.appliedBaseClp === 'number'
              ? Math.round(o.appliedBaseClp)
              : tariffConfig.weekdayBaseClp,
          appliedSkuValueClp:
            typeof o.appliedSkuValueClp === 'number'
              ? Math.round(o.appliedSkuValueClp)
              : tariffConfig.skuValueClp,
          appliedMinSku:
            typeof o.appliedMinSku === 'number'
              ? Math.max(1, Math.round(o.appliedMinSku))
              : tariffConfig.minSkuCount,
          appliedRetentionPercent:
            typeof o.appliedRetentionPercent === 'number'
              ? o.appliedRetentionPercent
              : tariffConfig.retentionPercent,
          isHolidayOrWeekend:
            typeof o.isHolidayOrWeekend === 'boolean'
              ? o.isHolidayOrWeekend
              : Boolean(o.holidayOrWeekend),
          grossClp: typeof o.grossClp === 'number' ? Math.round(o.grossClp) : 0,
          estimatedRetentionClp:
            typeof o.estimatedRetentionClp === 'number' ? Math.round(o.estimatedRetentionClp) : 0,
          estimatedNetClp: typeof o.estimatedNetClp === 'number' ? Math.round(o.estimatedNetClp) : 0,
          syncId: typeof o.syncId === 'string' && o.syncId ? o.syncId : generateUuid(),
          updatedAtMillis: now,
        }))
    : [];

  const dailyNotes: DailyNoteEntity[] = Array.isArray(obj.dailyNotes)
    ? obj.dailyNotes
        .filter((n): n is Record<string, unknown> => Boolean(n && typeof n === 'object'))
        .filter(
          (n) =>
            typeof n.dateIso === 'string' &&
            n.dateIso.trim().length > 0 &&
            typeof n.note === 'string' &&
            n.note.trim().length > 0
        )
        .map((n) => ({
          dateIso: String(n.dateIso),
          note: String(n.note),
          updatedAtMillis: now,
        }))
    : [];

  const bonuses: BonusEntity[] = Array.isArray(obj.bonuses)
    ? obj.bonuses
        .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
        .map((b, idx) => ({
          id: typeof b.id === 'number' && b.id > 0 ? Math.round(b.id) : idx + 1,
          scopeType: b.scopeType === 'WEEK' ? 'WEEK' : 'DAY',
          targetKey: typeof b.targetKey === 'string' ? b.targetKey : getChileTodayIso(),
          title: typeof b.title === 'string' && b.title.trim() ? b.title : 'Bono',
          amountClp: typeof b.amountClp === 'number' ? Math.max(0, Math.round(b.amountClp)) : 0,
          isGross: typeof b.isGross === 'boolean' ? b.isGross : Boolean(b.gross),
          note: typeof b.note === 'string' ? b.note : '',
          createdAtMillis: typeof b.createdAtMillis === 'number' ? b.createdAtMillis : now,
          syncId: typeof b.syncId === 'string' && b.syncId ? b.syncId : generateUuid(),
          updatedAtMillis: now,
        }))
    : [];

  const manualHolidays: ManualHolidayEntity[] = Array.isArray(obj.manualHolidays)
    ? obj.manualHolidays
        .filter((h): h is Record<string, unknown> => Boolean(h && typeof h === 'object'))
        .filter((h) => typeof h.dateIso === 'string' && h.dateIso.trim().length > 0)
        .map((h) => ({
          dateIso: String(h.dateIso),
          isHoliday:
            typeof h.isHoliday === 'boolean'
              ? h.isHoliday
              : typeof h.holiday === 'boolean'
                ? h.holiday
                : true,
          label: typeof h.label === 'string' && h.label.trim() ? h.label : 'Feriado especial',
          updatedAtMillis: now,
        }))
    : [];

  const walletMovements: WalletMovementEntity[] = [];
  if (Array.isArray(obj.walletMovements)) {
    const seenIds = new Set<number>();
    const seenSyncIds = new Set<string>();
    const seenLinkedPayments = new Set<string>();

    obj.walletMovements.forEach((rawItem, idx) => {
      const ctx = `walletMovements[${idx}]`;
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        throw new Error(`Estructura inválida en '${ctx}'.`);
      }
      const w = rawItem as Record<string, unknown>;

      let id = 0;
      if (w.id !== undefined && w.id !== null) {
        if (typeof w.id !== 'number' || !Number.isInteger(w.id) || w.id < 0) {
          throw new Error(`Campo 'id' inválido en '${ctx}.id'.`);
        }
        id = w.id;
        if (id > 0) {
          if (seenIds.has(id)) {
            throw new Error(`Hay movimientos de billetera con 'id' duplicado (${id}) en ${ctx}.`);
          }
          seenIds.add(id);
        }
      }

      const syncId = typeof w.syncId === 'string' ? w.syncId.trim() : '';
      if (!syncId) {
        throw new Error(`Campo 'syncId' requerido en '${ctx}.syncId'.`);
      }
      if (seenSyncIds.has(syncId)) {
        throw new Error(
          `Hay movimientos de billetera con 'syncId' duplicado ('${syncId}') en ${ctx}.`
        );
      }
      seenSyncIds.add(syncId);

      const typeRaw = String(w.type ?? '');
      if (typeRaw !== 'INGRESO' && typeRaw !== 'RETIRO' && typeRaw !== 'AJUSTE') {
        throw new Error(`Tipo de movimiento inválido en '${ctx}.type': '${typeRaw}'.`);
      }
      const type = typeRaw as WalletMovementType;

      if (typeof w.amountClp !== 'number' || !Number.isInteger(w.amountClp)) {
        throw new Error(`Campo 'amountClp' inválido en '${ctx}.amountClp'.`);
      }
      const amountClp = w.amountClp;
      if ((type === 'INGRESO' || type === 'RETIRO') && amountClp < 1) {
        throw new Error(`El monto debe ser mayor o igual a 1 en '${ctx}.amountClp'.`);
      }

      const timestampMillis =
        typeof w.timestampMillis === 'number' &&
        Number.isInteger(w.timestampMillis) &&
        w.timestampMillis >= 0
          ? w.timestampMillis
          : (() => {
              throw new Error(`Campo 'timestampMillis' inválido en '${ctx}.timestampMillis'.`);
            })();

      const updatedAtMillis =
        typeof w.updatedAtMillis === 'number' &&
        Number.isInteger(w.updatedAtMillis) &&
        w.updatedAtMillis >= 0
          ? w.updatedAtMillis
          : now;

      const rawLinked =
        typeof w.linkedPaymentSyncId === 'string' && w.linkedPaymentSyncId.trim().length > 0
          ? w.linkedPaymentSyncId.trim()
          : null;
      if (rawLinked) {
        if (seenLinkedPayments.has(rawLinked)) {
          throw new Error(
            `Hay movimientos de billetera duplicados para el pago '${rawLinked}' en ${ctx}.`
          );
        }
        seenLinkedPayments.add(rawLinked);
      }

      let discountClp = 0;
      let netAmountClp = 0;
      if (type === 'RETIRO') {
        const rawDisc =
          w.discountClp === undefined || w.discountClp === null ? 0 : w.discountClp;
        if (typeof rawDisc !== 'number' || !Number.isInteger(rawDisc) || rawDisc < 0) {
          throw new Error(`Descuento inválido en '${ctx}.discountClp'.`);
        }
        if (rawDisc > amountClp) {
          throw new Error(
            `El descuento (${rawDisc}) no puede superar el monto (${amountClp}) en '${ctx}.discountClp'.`
          );
        }
        discountClp = rawDisc;

        if (w.netAmountClp === undefined || w.netAmountClp === null) {
          netAmountClp = Math.max(0, amountClp - discountClp);
        } else if (typeof w.netAmountClp !== 'number' || !Number.isInteger(w.netAmountClp)) {
          throw new Error(`Monto neto inválido en '${ctx}.netAmountClp'.`);
        } else {
          netAmountClp = Math.min(amountClp, Math.max(0, w.netAmountClp));
        }
      }

      let withdrawalStatus: WithdrawalStatus | null = null;
      if (w.withdrawalStatus !== undefined && w.withdrawalStatus !== null) {
        if (w.withdrawalStatus !== 'EN_CAMINO' && w.withdrawalStatus !== 'RECIBIDO') {
          throw new Error(`Estado de retiro inválido en '${ctx}.withdrawalStatus'.`);
        }
        withdrawalStatus = w.withdrawalStatus;
      }

      let receivedAmountClp: number | null = null;
      if (w.receivedAmountClp !== undefined && w.receivedAmountClp !== null) {
        if (
          typeof w.receivedAmountClp !== 'number' ||
          !Number.isInteger(w.receivedAmountClp) ||
          w.receivedAmountClp < 0
        ) {
          throw new Error(`Monto real recibido inválido en '${ctx}.receivedAmountClp'.`);
        }
        receivedAmountClp = w.receivedAmountClp;
      }

      let receivedDifferenceClp: number | null = null;
      if (w.receivedDifferenceClp !== undefined && w.receivedDifferenceClp !== null) {
        if (typeof w.receivedDifferenceClp !== 'number' || !Number.isInteger(w.receivedDifferenceClp)) {
          throw new Error(`Diferencia recibida inválida en '${ctx}.receivedDifferenceClp'.`);
        }
        receivedDifferenceClp = w.receivedDifferenceClp;
      }

      let receivedAtMillis: number | null = null;
      if (w.receivedAtMillis !== undefined && w.receivedAtMillis !== null) {
        if (
          typeof w.receivedAtMillis !== 'number' ||
          !Number.isInteger(w.receivedAtMillis) ||
          w.receivedAtMillis < 0
        ) {
          throw new Error(`Fecha de recepción inválida en '${ctx}.receivedAtMillis'.`);
        }
        receivedAtMillis = w.receivedAtMillis;
      }

      let deliveryDurationMillis: number | null = null;
      if (w.deliveryDurationMillis !== undefined && w.deliveryDurationMillis !== null) {
        if (
          typeof w.deliveryDurationMillis !== 'number' ||
          !Number.isInteger(w.deliveryDurationMillis)
        ) {
          throw new Error(`Duración de entrega inválida en '${ctx}.deliveryDurationMillis'.`);
        }
        deliveryDurationMillis = w.deliveryDurationMillis;
      }

      walletMovements.push({
        id,
        syncId,
        type,
        amountClp,
        timestampMillis,
        linkedPaymentSyncId: rawLinked,
        discountClp,
        netAmountClp,
        withdrawalStatus,
        receivedAmountClp,
        receivedDifferenceClp,
        receivedAtMillis,
        deliveryDurationMillis,
        updatedAtMillis,
      });
    });
  }

  const receivedPayments: ReceivedPaymentEntity[] = [];
  if (Array.isArray(obj.receivedPayments)) {
    const seenIds = new Set<number>();
    const seenSyncIds = new Set<string>();

    obj.receivedPayments.forEach((rawItem, idx) => {
      const ctx = `receivedPayments[${idx}]`;
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        throw new Error(`Estructura inválida en '${ctx}'.`);
      }
      const p = rawItem as Record<string, unknown>;

      let id = 0;
      if (p.id !== undefined && p.id !== null) {
        if (typeof p.id !== 'number' || !Number.isInteger(p.id) || p.id < 0) {
          throw new Error(`Campo 'id' inválido en '${ctx}.id'.`);
        }
        id = p.id;
        if (id > 0) {
          if (seenIds.has(id)) {
            throw new Error(`Hay pagos recibidos con 'id' duplicado (${id}) en ${ctx}.`);
          }
          seenIds.add(id);
        }
      }

      const syncId = typeof p.syncId === 'string' ? p.syncId.trim() : '';
      if (!syncId) {
        throw new Error(`Campo 'syncId' requerido en '${ctx}.syncId'.`);
      }
      if (seenSyncIds.has(syncId)) {
        throw new Error(
          `Hay pagos recibidos con 'syncId' duplicado ('${syncId}') en ${ctx}.`
        );
      }
      seenSyncIds.add(syncId);

      if (typeof p.amountClp !== 'number' || !Number.isInteger(p.amountClp) || p.amountClp < 1) {
        throw new Error(`Campo 'amountClp' inválido en '${ctx}.amountClp'.`);
      }
      const amountClp = p.amountClp;

      const timestampMillis =
        typeof p.timestampMillis === 'number' &&
        Number.isInteger(p.timestampMillis) &&
        p.timestampMillis >= 0
          ? p.timestampMillis
          : (() => {
              throw new Error(`Campo 'timestampMillis' inválido en '${ctx}.timestampMillis'.`);
            })();

      const rawDateIso = typeof p.dateIso === 'string' ? p.dateIso.trim() : '';
      const dateIso = /^\d{4}-\d{2}-\d{2}$/.test(rawDateIso)
        ? rawDateIso
        : getChileNowParts(timestampMillis).dateIso;

      const note = typeof p.note === 'string' ? p.note : '';

      const updatedAtMillis =
        typeof p.updatedAtMillis === 'number' &&
        Number.isInteger(p.updatedAtMillis) &&
        p.updatedAtMillis >= 0
          ? p.updatedAtMillis
          : now;

      receivedPayments.push({
        id,
        syncId,
        amountClp,
        timestampMillis,
        dateIso,
        note,
        updatedAtMillis,
      });
    });
  }

  const validTombTypes = new Set<TombstoneEntityType>([
    'ORDER',
    'DAILY_NOTE',
    'BONUS',
    'MANUAL_HOLIDAY',
    'WALLET_MOVEMENT',
    'RECEIVED_PAYMENT',
  ]);
  const syncTombstones: SyncTombstoneEntity[] = Array.isArray(obj.syncTombstones)
    ? obj.syncTombstones
        .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
        .filter(
          (t) =>
            typeof t.entityType === 'string' &&
            validTombTypes.has(t.entityType as TombstoneEntityType) &&
            typeof t.syncId === 'string' &&
            t.syncId.trim().length > 0
        )
        .map((t) => ({
          entityType: t.entityType as TombstoneEntityType,
          syncId: String(t.syncId).trim(),
          deletedAtMillis:
            typeof t.deletedAtMillis === 'number' && t.deletedAtMillis >= 0
              ? Math.round(t.deletedAtMillis)
              : now,
        }))
    : [];

  return {
    app: 'Control Pickers',
    version: typeof obj.version === 'number' ? obj.version : CURRENT_BACKUP_VERSION,
    exportedAtMillis: typeof obj.exportedAtMillis === 'number' ? obj.exportedAtMillis : now,
    tariffConfig,
    orders,
    dailyNotes,
    bonuses,
    manualHolidays,
    walletMovements,
    receivedPayments,
    syncTombstones,
  };
}
