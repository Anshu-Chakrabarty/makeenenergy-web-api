import { Injectable } from '@nestjs/common';
import {
  assertPlant,
  plantScope,
  plantWhere,
  type PlantNeed,
} from '../../common/access/plant-scope';
import { dayOf, isoDay } from '../../common/db/people-names';
import type { RequestContext } from '../../common/security/request-context';
import { Prisma } from '../../generated/prisma/client';
import {
  GRAPH_TREND_MONTHS,
  addDays,
  firstDayOfMonth,
  formatDate,
  formatMonthYear,
  lastDayOfMonth,
  manHourSettingSchema,
  monthsEnding,
  shortDayLabel,
  shortMonthLabel,
  sumDecimals,
  type GraphChart,
  type GraphsMeta,
  type GraphsQuery,
  type GraphsView,
  type ManHourSetting,
} from '../../shared';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import type { ResolvedAccess } from '../access/access.service';
import { AuditAction, AuditLogService } from '../audit-log/audit-log.service';
import { summaryOf, SUMMARY_DAILY_KEYS } from '../monthly-mis/monthly-mis.mapper';
import { defaultMonth } from '../monthly-mis/monthly-mis.service';

const MODULE = 'GRAPHS' as const;
export const GRAPHS_NEED = {
  view: { module: MODULE, capability: 'VIEW' },
  download: { module: MODULE, capability: 'DOWNLOAD' },
} as const satisfies Record<string, PlantNeed>;

/** App setting holding the GR-4 switch (Off by default). */
export const MAN_HOUR_SETTING = 'graphs.manHour';
const MAN_HOUR_OFF: ManHourSetting = { enabled: false, hoursPerShift: null };

const fixed = (v: Prisma.Decimal | null, dp: number): string | null =>
  v === null ? null : v.toFixed(dp);
const decimalLike = (v: unknown): v is { toFixed: (dp: number) => string } =>
  v !== null && typeof v === 'object' && typeof Reflect.get(v, 'toFixed') === 'function';

const dailySelect = {
  reportDate: true,
  status: true,
  physicalStock: true,
  bulkReceipts: true,
  accuracyBeyond100: true,
  cylFilled142: true,
  cylFilled19: true,
  cylFilledOther: true,
  ...Object.fromEntries(SUMMARY_DAILY_KEYS.map((k) => [k, true])),
} as Prisma.DailyMisSelect;

interface Series {
  key: string;
  label: string;
  unit?: string;
}

/** How many digits sit after the point (for table totals that mix 2-dp and 3-dp series). */
function decimalScale(text: string): number {
  const i = text.indexOf('.');
  return i < 0 ? 0 : text.length - i - 1;
}

/** One chart plus its table: the table repeats the chart's numbers (GR-0). */
function chart(
  def: Omit<GraphChart, 'table' | 'points'> & {
    firstColumn: string;
    points: {
      label: string;
      tableLabel: string;
      values: Record<string, string | null>;
      pending?: boolean;
    }[];
    total?: boolean;
  },
): GraphChart {
  const { firstColumn, total, points, ...rest } = def;
  const columns = [firstColumn, ...def.series.map((s) => s.label), ...(total ? ['Total'] : [])];
  const rows = points.map((p) => {
    const cells = def.series.map((s) => p.values[s.key] ?? null);
    const present = cells.filter((c): c is string => c !== null);
    // Stock gain/loss is 3 dp; diesel/power totals stay 2 dp. Match the widest value present.
    const scale = present.reduce((max, v) => Math.max(max, decimalScale(v)), 2);
    return [
      p.tableLabel,
      ...cells,
      ...(total ? [present.length === 0 ? null : sumDecimals(present, scale)] : []),
    ];
  });
  return {
    ...rest,
    points: points.map((p) => ({
      label: p.label,
      values: p.values,
      ...(p.pending ? { pending: true } : {}),
    })),
    table: { columns, rows },
  };
}

/**
 * Graphs (spec “Graphs”, GR-0…GR-8). Charts are made only from numbers already saved: Approved
 * Daily MIS and Approved Monthly MIS of one plant (D-125). Daily charts cover the chosen month;
 * trend charts the six months up to it. Nothing is typed here.
 */
@Injectable()
export class GraphsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  private asActor<T>(access: ResolvedAccess, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.runAs({ userId: access.userId, isAdmin: access.isAdmin }, fn);
  }

  async manHour(tx: Tx): Promise<ManHourSetting> {
    const s = await tx.appSetting.findUnique({ where: { key: MAN_HOUR_SETTING } });
    const parsed = manHourSettingSchema.safeParse(s?.value);
    return parsed.success ? parsed.data : MAN_HOUR_OFF;
  }

  /** GR-4: Admin switches the man-hour formula On once hours per shift are given. */
  async setManHour(
    access: ResolvedAccess,
    input: ManHourSetting,
    ctx: RequestContext,
  ): Promise<ManHourSetting> {
    return this.asActor(access, async (tx) => {
      const before = await this.manHour(tx);
      const value = { enabled: input.enabled, hoursPerShift: input.hoursPerShift };
      await tx.appSetting.upsert({
        where: { key: MAN_HOUR_SETTING },
        create: { key: MAN_HOUR_SETTING, value, updatedById: access.userId },
        update: { value, updatedById: access.userId },
      });
      await this.audit.record(
        {
          action: AuditAction.UPDATE,
          entity: 'app_setting',
          entityId: MAN_HOUR_SETTING,
          actorId: access.userId,
          before: { ...before },
          after: value,
          ctx,
        },
        tx,
      );
      return value;
    });
  }

  /**
   * Prefer the newest month that already has Approved Daily or Monthly MIS for this plant,
   * so Graphs open on figures instead of an empty calendar month.
   */
  private async latestMonthWithFigures(tx: Tx, plantId: string): Promise<string | null> {
    const [daily, monthly] = await Promise.all([
      tx.dailyMis.findFirst({
        where: { plantId, status: 'APPROVED' },
        orderBy: { reportDate: 'desc' },
        select: { reportDate: true },
      }),
      tx.monthlyMis.findFirst({
        where: { plantId, status: 'APPROVED' },
        orderBy: { month: 'desc' },
        select: { month: true },
      }),
    ]);
    const fromDaily = daily ? isoDay(daily.reportDate).slice(0, 7) : null;
    const fromMonthly = monthly ? isoDay(monthly.month).slice(0, 7) : null;
    if (fromDaily && fromMonthly) return fromDaily >= fromMonthly ? fromDaily : fromMonthly;
    return fromDaily ?? fromMonthly;
  }

  /**
   * First plant+month that already has Approved figures in this login's scope.
   * Graphs otherwise open on the first plant name (often Barmer) with only Pending MIS.
   */
  async preferred(access: ResolvedAccess): Promise<{ plantId: string; month: string } | null> {
    return this.asActor(access, async (tx) => {
      const scope = plantScope(access, GRAPHS_NEED.view);
      if (!scope.all && scope.plantIds.length === 0) return null;
      const where = plantWhere(scope);
      const [daily, monthly] = await Promise.all([
        tx.dailyMis.findFirst({
          where: { ...where, status: 'APPROVED' },
          orderBy: { reportDate: 'desc' },
          select: { plantId: true, reportDate: true },
        }),
        tx.monthlyMis.findFirst({
          where: { ...where, status: 'APPROVED' },
          orderBy: { month: 'desc' },
          select: { plantId: true, month: true },
        }),
      ]);
      const dailyMonth = daily ? isoDay(daily.reportDate).slice(0, 7) : null;
      const monthlyMonth = monthly ? isoDay(monthly.month).slice(0, 7) : null;
      if (daily && dailyMonth && monthly && monthlyMonth) {
        return dailyMonth >= monthlyMonth
          ? { plantId: daily.plantId, month: dailyMonth }
          : { plantId: monthly.plantId, month: monthlyMonth };
      }
      if (daily && dailyMonth) return { plantId: daily.plantId, month: dailyMonth };
      if (monthly && monthlyMonth) return { plantId: monthly.plantId, month: monthlyMonth };
      return null;
    });
  }

  private async board(access: ResolvedAccess, q: GraphsQuery): Promise<GraphsView> {
    assertPlant(access, q.plantId, GRAPHS_NEED.view);
    return this.asActor(access, async (tx) => {
      const month = q.month ?? (await this.latestMonthWithFigures(tx, q.plantId)) ?? defaultMonth();
      const months = monthsEnding(month, GRAPH_TREND_MONTHS);
      const first = months[0] ?? month;
      const plant = await tx.plant.findFirst({
        where: { id: q.plantId, deletedAt: null },
        select: { id: true, name: true, code: true },
      });
      const manHour = await this.manHour(tx);
      const daily = await tx.dailyMis.findMany({
        where: {
          plantId: q.plantId,
          status: { in: ['APPROVED', 'PENDING', 'RETURNED'] },
          reportDate: {
            gte: dayOf(firstDayOfMonth(first)),
            lte: dayOf(lastDayOfMonth(month)),
          },
        },
        select: dailySelect,
        orderBy: { reportDate: 'asc' },
      });
      const monthly = await tx.monthlyMis.findMany({
        where: {
          plantId: q.plantId,
          month: { gte: dayOf(firstDayOfMonth(first)), lte: dayOf(firstDayOfMonth(month)) },
        },
        select: {
          status: true,
          month: true,
          ebUnits: true,
          dgUnits: true,
          dieselDg: true,
          dieselFireEngine: true,
          operatingCostPerMt: true,
          tenderCostPerMt: true,
          capsUsedPct: true,
          sealsUsedPct: true,
          oRingsReplacedPct: true,
          valvesReplacedPct: true,
        },
      });
      return {
        plant: plant ?? { id: q.plantId, name: '—', code: '' },
        month,
        months,
        charts: this.charts(month, months, daily, monthly, manHour),
        manHour,
      };
    });
  }

  async meta(access: ResolvedAccess, q: GraphsQuery): Promise<GraphsMeta> {
    const v = await this.board(access, q);
    return { plant: v.plant, month: v.month, months: v.months, manHour: v.manHour };
  }

  async chartsOnly(access: ResolvedAccess, q: GraphsQuery): Promise<GraphChart[]> {
    return (await this.board(access, q)).charts;
  }

  /** Full board for export — meta + charts from one load. */
  async view(access: ResolvedAccess, q: GraphsQuery): Promise<GraphsView> {
    return this.board(access, q);
  }

  private charts(
    month: string,
    months: string[],
    daily: object[],
    monthly: {
      status: string;
      month: Date;
      ebUnits: Prisma.Decimal | null;
      dgUnits: Prisma.Decimal | null;
      dieselDg: Prisma.Decimal | null;
      dieselFireEngine: Prisma.Decimal | null;
      operatingCostPerMt: Prisma.Decimal | null;
      tenderCostPerMt: Prisma.Decimal | null;
      capsUsedPct: Prisma.Decimal | null;
      sealsUsedPct: Prisma.Decimal | null;
      oRingsReplacedPct: Prisma.Decimal | null;
      valvesReplacedPct: Prisma.Decimal | null;
    }[],
    manHour: ManHourSetting,
  ): GraphChart[] {
    // Prisma Decimals and plain ints/numbers both appear on Daily MIS (e.g. accuracy % vs
    // cylFilled*). Treat both as figures — ints used to be skipped, which zeroed fill weights.
    const dec = (r: object, k: string, dp: number): string | null => {
      const v: unknown = Reflect.get(r, k);
      if (decimalLike(v)) return v.toFixed(dp);
      if (typeof v === 'number' && Number.isFinite(v)) return v.toFixed(dp);
      if (typeof v === 'string' && v.trim() !== '') {
        const n = Number(v);
        if (Number.isFinite(n)) return n.toFixed(dp);
      }
      return null;
    };
    const dayOfRow = (r: object): string => {
      const v: unknown = Reflect.get(r, 'reportDate');
      return v instanceof Date ? isoDay(v) : '';
    };
    const days: string[] = [];
    for (let d = firstDayOfMonth(month); d <= lastDayOfMonth(month); d = addDays(d, 1))
      days.push(d);
    const inMonth = new Map(
      daily.filter((r) => dayOfRow(r).startsWith(month)).map((r) => [dayOfRow(r), r]),
    );
    const approved = (r: object): boolean => Reflect.get(r, 'status') === 'APPROVED';
    const perDay = (
      values: (r: object) => Record<string, string | null>,
      series: Series[],
    ): {
      label: string;
      tableLabel: string;
      values: Record<string, string | null>;
      pending?: boolean;
    }[] =>
      days.map((d) => {
        const r = inMonth.get(d);
        const ok = r !== undefined && approved(r);
        return {
          label: shortDayLabel(d),
          tableLabel: formatDate(d),
          pending: r !== undefined && !ok,
          values: ok && r ? values(r) : Object.fromEntries(series.map((s) => [s.key, null])),
        };
      });
    const monthlyOf = new Map(monthly.map((m) => [isoDay(m.month).slice(0, 7), m]));
    const dailyByMonth = new Map(
      months.map((m) => [m, daily.filter((r) => approved(r) && dayOfRow(r).startsWith(m))]),
    );
    const perMonth = (
      values: (m: string) => Record<string, string | null>,
    ): { label: string; tableLabel: string; values: Record<string, string | null> }[] =>
      months.map((m) => ({
        label: shortMonthLabel(m),
        tableLabel: formatMonthYear(m),
        values: values(m),
      }));
    const monthCols = (
      pick: (m: (typeof monthly)[number]) => Record<string, string | null>,
      series: Series[],
    ) =>
      months.map((m) => {
        const row = monthlyOf.get(m);
        const pending = row !== undefined && row.status !== 'APPROVED';
        return {
          label: shortMonthLabel(m),
          tableLabel: formatMonthYear(m),
          pending,
          values: row ? pick(row) : Object.fromEntries(series.map((s) => [s.key, null])),
        };
      });

    const s1: Series[] = [{ key: 'gainLoss', label: 'Stock gain / loss (MT)' }];
    const s2: Series[] = [
      { key: 'dg', label: 'DG (litres)' },
      { key: 'fireEngine', label: 'Fire engine (litres)' },
    ];
    const s3: Series[] = [
      { key: 'eb', label: 'EB units (kWh)' },
      { key: 'dg', label: 'DG units (kWh)' },
    ];
    const shiftHours = manHour.hoursPerShift ?? 8;
    const s4: Series[] = [
      // Three different units: each is drawn in its own panel (no second y-axis, D-128).
      { key: 'production', label: 'Production (MT)', unit: 'MT' },
      { key: 'otHours', label: 'OT hours', unit: 'hours' },
      { key: 'perManHour', label: 'MT per man hour', unit: 'MT per man hour' },
    ];
    const s5: Series[] = [
      { key: 'operating', label: 'Operating cost / MT (Rs.)' },
      { key: 'tender', label: 'Tender cost / MT (Rs.)' },
    ];
    const s6: Series[] = [
      { key: 'caps', label: 'Caps %' },
      { key: 'seals', label: 'Seals %' },
      { key: 'oRings', label: 'O-rings %' },
      { key: 'valves', label: 'Valves %' },
    ];
    const s7: Series[] = [
      { key: 'zero', label: '0 gms %' },
      { key: 'p50', label: '±50 gms %' },
      { key: 'p100', label: '±100 gms %' },
      { key: 'beyond', label: 'Beyond ±100 gms %' },
    ];
    const s8: Series[] = [
      { key: 'stock', label: 'Physical stock (MT)' },
      { key: 'receipts', label: 'Receipts (MT)' },
      { key: 'despatch', label: 'Despatch (MT)' },
    ];
    const monthLabel = formatMonthYear(month);
    const trend = `${formatMonthYear(months[0] ?? month)} to ${monthLabel}`;

    return [
      chart({
        id: 1,
        title: 'Daily stock gain or loss',
        source: `Approved Daily MIS, stock gain or loss · ${monthLabel}`,
        kind: 'bar',
        unit: 'MT',
        series: s1,
        firstColumn: 'Date',
        points: perDay((r) => ({ gainLoss: dec(r, 'stockGainLoss', 3) }), s1),
        total: true,
        note: 'Business check: unexplained loss needs a yard count against receipts and despatch. Blank = no approved Daily MIS. 0 = a saved zero. Saved but not approved days are marked.',
      }),
      chart({
        id: 2,
        title: 'Diesel use by month',
        source: `Monthly MIS diesel · ${trend}`,
        kind: 'stacked',
        unit: 'litres',
        series: s2,
        firstColumn: 'Month',
        points: monthCols(
          (m) => ({ dg: fixed(m.dieselDg, 2), fireEngine: fixed(m.dieselFireEngine, 2) }),
          s2,
        ),
        total: true,
        note: 'Business check: a jump in DG diesel usually means more generator running hours.',
      }),
      chart({
        id: 3,
        title: 'Electricity use by month',
        source: `Monthly MIS electricity · ${trend}`,
        kind: 'stacked',
        unit: 'kWh',
        series: s3,
        firstColumn: 'Month',
        points: monthCols((m) => ({ eb: fixed(m.ebUnits, 2), dg: fixed(m.dgUnits, 2) }), s3),
        total: true,
        note: 'Business check: higher EB with flat production can mean idle load. Unit is kWh. Saved but not approved months are marked; blank months have no Monthly MIS.',
      }),
      chart({
        id: 4,
        title: 'Production and labour',
        source: `Approved Daily MIS, production and OT hours · ${trend}`,
        kind: 'grouped',
        unit: 'MT / hours',
        series: s4,
        firstColumn: 'Month',
        points: perMonth((m) => {
          const rows = dailyByMonth.get(m) ?? [];
          if (rows.length === 0) return Object.fromEntries(s4.map((s) => [s.key, null]));
          const s = summaryOf(rows);
          const shifts = Number(s.totalShifts);
          const ot = Number(s.totalOtHours);
          const denom = shifts * shiftHours + (Number.isFinite(ot) ? ot : 0);
          const production = s.totalProduction;
          const out: Record<string, string | null> = {
            production,
            otHours: s.totalOtHours,
            // Skip the ratio when production was not saved — Decimal(null) used to 500 the page.
            perManHour:
              denom > 0 && production !== null && production !== ''
                ? new Prisma.Decimal(production).div(denom).toFixed(3)
                : null,
          };
          return out;
        }),
        note: `Business check: rising OT with flat production means labour is not matching output. MT per man hour = production MT ÷ (shifts × ${String(shiftHours)} hours per shift + OT hours).`,
      }),
      chart({
        id: 5,
        title: 'Cost of one tonne',
        source: `Monthly MIS operating cost and tender cost per MT · ${trend}`,
        kind: 'line',
        unit: 'Rs. / MT',
        series: s5,
        firstColumn: 'Month',
        points: monthCols(
          (m) => ({
            operating: fixed(m.operatingCostPerMt, 2),
            tender: fixed(m.tenderCostPerMt, 2),
          }),
          s5,
        ),
        note: 'Business check: operating cost above tender means the plant is running dearer than the contract rate.',
      }),
      chart({
        id: 6,
        title: 'Spare parts used',
        source: `Monthly MIS spare usage · ${trend}`,
        kind: 'grouped',
        unit: '%',
        series: s6,
        firstColumn: 'Month',
        points: monthCols(
          (m) => ({
            caps: fixed(m.capsUsedPct, 2),
            seals: fixed(m.sealsUsedPct, 2),
            oRings: fixed(m.oRingsReplacedPct, 2),
            valves: fixed(m.valvesReplacedPct, 2),
          }),
          s6,
        ),
        note: 'Business check: a sharp rise in seals or O-rings often points to leaks or sealing issues on the line.',
      }),
      chart({
        id: 7,
        title: 'Cylinder filling accuracy',
        source: `Approved Daily MIS filling accuracy, weighted by cylinders filled · ${trend}`,
        kind: 'stacked100',
        unit: '%',
        series: s7,
        firstColumn: 'Month',
        points: perMonth((m) => {
          const rows = dailyByMonth.get(m) ?? [];
          if (rows.length === 0) return Object.fromEntries(s7.map((s) => [s.key, null]));
          const weight = (r: object): number => {
            const n = (k: string): number => {
              const v = dec(r, k, 0);
              return v === null ? 0 : Number(v);
            };
            return n('cylFilled142') + n('cylFilled19') + n('cylFilledOther');
          };
          const weighted = (key: string): string | null => {
            let num = 0;
            let den = 0;
            for (const r of rows) {
              const pct = dec(r, key, 2);
              const w = weight(r);
              if (pct === null || w <= 0) continue;
              num += Number(pct) * w;
              den += w;
            }
            return den === 0 ? null : (num / den).toFixed(2);
          };
          return {
            zero: weighted('accuracyZero'),
            p50: weighted('accuracy50'),
            p100: weighted('accuracy100'),
            beyond: weighted('accuracyBeyond100'),
          };
        }),
        note: 'Business check: growth in “beyond ±100 g” needs a filling-station check. Each day is weighted by cylinders filled. Blank month = no approved Daily MIS.',
      }),
      chart({
        id: 8,
        title: 'Stock, receipts and despatch',
        source: `Approved Daily MIS, physical stock, receipts and despatch · ${monthLabel}`,
        kind: 'grouped',
        unit: 'MT',
        series: s8,
        firstColumn: 'Date',
        points: perDay(
          (r) => ({
            stock: dec(r, 'physicalStock', 3),
            receipts: dec(r, 'bulkReceipts', 3),
            despatch: sumDecimals(
              [
                'normalCylinderDespatch',
                'normalTtLoading',
                'otCylinderDespatch',
                'otTtLoading',
              ].map((k) => dec(r, k, 3)),
              3,
            ),
          }),
          s8,
        ),
        note: 'Business check: despatch without matching receipts should draw stock down; the reverse builds stock. Blank = no approved Daily MIS. 0 = a saved zero.',
      }),
    ];
  }
}
