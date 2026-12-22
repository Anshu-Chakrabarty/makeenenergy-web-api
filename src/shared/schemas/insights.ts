// MAKEEN domain contract — identical copy in api/src/shared and web/src/shared.
// Edit both copies together; CI (contract.yml) fails if they differ. See DECISIONS D-49.

import { z } from 'zod';
import {
  addDays,
  daysBetween,
  firstDayOfMonth,
  isFutureIstDate,
  isFutureIstMonth,
  isIsoDate,
  isIsoMonth,
  istToday,
  lastDayOfMonth,
  monthOf,
  type IsoDate,
  type IsoMonth,
} from '../ist';
import { FIELD_MESSAGES } from './field-values';
import { MONTHLY_MIS_MESSAGES } from './monthly-mis';
import { gridQueryShape, plantIdsFilterField, type GridFieldMap } from './grid';

export const INSIGHT_MESSAGES = {
  dateOrMonth: 'Choose a date or a month, not both.',
  plantRequired: 'Select plant',
  rangeTooLong: 'Choose at most 31 days.',
  overviewTooLong: 'Choose at most 180 days.',
  hoursRequired: 'Enter the hours per shift (1–24) before switching the formula on.',
  searchTooShort: 'Type at least 2 characters.',
} as const;

const pastDate = z
  .string()
  .refine((v) => isIsoDate(v), FIELD_MESSAGES.dateInvalid)
  .refine((v) => !isIsoDate(v) || !isFutureIstDate(v), FIELD_MESSAGES.dateFuture)
  .optional();
const pastMonth = z
  .string()
  .refine((v) => isIsoMonth(v), MONTHLY_MIS_MESSAGES.monthInvalid)
  .refine((v) => !isIsoMonth(v) || !isFutureIstMonth(v), MONTHLY_MIS_MESSAGES.monthFuture)
  .optional();

function oneOf(
  v: {
    date?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    month?: string | undefined;
  },
  ctx: z.RefinementCtx,
) {
  if ((v.date || v.from || v.to) && v.month)
    ctx.addIssue({ code: 'custom', path: ['month'], message: INSIGHT_MESSAGES.dateOrMonth });
  if (v.from && v.to && v.to < v.from)
    ctx.addIssue({ code: 'custom', path: ['to'], message: 'End date must be on or after start date.' });
}

// ───────────────────────────────────────────── Dashboard (DASH-*, BTN-D1…D4)

export const DASHBOARD_MODULES = [
  'ALL',
  'DAILY_MIS',
  'MONTHLY_MIS',
  'DAILY_EXCEPTIONS',
  'LICENCES',
  'AUDIT',
] as const;
export type DashboardModule = (typeof DASHBOARD_MODULES)[number];

export const DASHBOARD_MODULE_LABEL: Readonly<Record<DashboardModule, string>> = {
  ALL: 'All Modules',
  DAILY_MIS: 'Daily MIS',
  MONTHLY_MIS: 'Monthly MIS',
  DAILY_EXCEPTIONS: 'Daily Exceptions',
  LICENCES: 'Licenses',
  AUDIT: 'Audit',
};

/** Dashboard search: Module → Plant → Date or Month (each step after the previous one). */
export const dashboardQuerySchema = z
  .object({
    module: z.enum(DASHBOARD_MODULES).default('ALL'),
    plantId: z.uuid().optional(),
    date: pastDate,
    month: pastMonth,
  })
  .superRefine(oneOf);
export type DashboardQuery = z.infer<typeof dashboardQuerySchema>;

export const dashboardExportSchema = dashboardQuerySchema.and(
  z.object({ format: z.enum(['xlsx', 'pdf']) }),
);

export const PERFORMANCE_RANGES = ['7D', '30D', '90D', '1Y'] as const;
export type PerformanceRange = (typeof PERFORMANCE_RANGES)[number];

export const performanceQuerySchema = z.object({
  range: z.enum(PERFORMANCE_RANGES).default('30D'),
  plantId: z.uuid().optional(),
});

// ───────────────────────────────────────────── Management Review (MR-*, BTN-P4)

/** Download layouts (MR-12, D-24): the standard one; more are added to this list later. */
export const REVIEW_LAYOUTS = ['standard'] as const;
export type ReviewLayout = (typeof REVIEW_LAYOUTS)[number];

/** Columns supported by the Management Review server-side grid. */
export const REVIEW_GRID_FIELDS = {
  plant: { kind: 'text', label: 'Plant' },
  status: { kind: 'text', label: 'MIS Status' },
  stockGainLoss: { kind: 'number', scale: 3, label: 'Stock Gain / Loss (MT)' },
  eldPct: { kind: 'number', scale: 2, label: 'Sort-Out ELD %' },
  oldPct: { kind: 'number', scale: 2, label: 'Sort-Out OLD %' },
  breakdownMinutes: { kind: 'number', scale: 0, label: 'Breakdown (min)' },
  marketReturns: { kind: 'number', scale: 0, label: 'Market Returns' },
  accuracyZero: { kind: 'number', scale: 2, label: 'Filling Accuracy — 0 g (%)' },
  exceptionText: { kind: 'text', label: 'Exception Highlight' },
  exceptionStatus: {
    kind: 'enum',
    options: ['NOT_INITIATED', 'PARTIAL', 'PENDING', 'COMPLETED'],
    label: 'Exception Status',
  },
  lapseDay: { kind: 'number', scale: 0, label: 'Lapse Days' },
  lapseMonth: { kind: 'number', scale: 0, label: 'Lapse Months' },
  lapseYear: { kind: 'number', scale: 0, label: 'Lapse Years' },
  projectedBottling: { kind: 'number', scale: 3, label: 'Projected Bottling (MT)' },
  minimumBottling: { kind: 'number', scale: 3, label: 'Minimum Bottling (MT)' },
  capacity: { kind: 'number', scale: 3, label: 'Capacity (MTPA)' },
  production: { kind: 'number', scale: 3, label: 'Production (MT)' },
  equipment: { kind: 'text', label: 'Equipment' },
} as const satisfies GridFieldMap;
export type ReviewGridField = keyof typeof REVIEW_GRID_FIELDS;

const reviewPackFilterShape = z.object({
  ...gridQueryShape(REVIEW_GRID_FIELDS),
  plantId: z.uuid().optional(),
  date: pastDate,
  from: pastDate,
  to: pastDate,
  month: pastMonth,
});

export const reviewPackQuerySchema = reviewPackFilterShape
  .extend({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(200).default(50),
  })
  .superRefine(oneOf);
export type ReviewPackQuery = z.infer<typeof reviewPackQuerySchema>;

export const reviewExportSchema = reviewPackQuerySchema.and(
  z.object({
    format: z.enum(['xlsx', 'pdf']),
    layout: z.enum(REVIEW_LAYOUTS).default('standard'),
  }),
);

/** Longest period the Operation Summary charts read. */
export const OVERVIEW_MAX_DAYS = 180;

const requiredPastDate = z
  .string()
  .refine((v) => isIsoDate(v), FIELD_MESSAGES.dateInvalid)
  .refine((v) => !isIsoDate(v) || !isFutureIstDate(v), FIELD_MESSAGES.dateFuture);

/** Filing and exceptions overview: one period (from–to) on one plant, several, or every plant in scope. */
export const overviewQuerySchema = z
  .object({
    plantId: z.uuid().optional(),
    plantIds: plantIdsFilterField(),
    from: requiredPastDate,
    to: requiredPastDate,
  })
  .superRefine((v, ctx) => {
    if (!isIsoDate(v.from) || !isIsoDate(v.to)) return;
    if (v.to < v.from)
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'End date must be on or after start date.',
      });
    else if (daysBetween(v.from, v.to) + 1 > OVERVIEW_MAX_DAYS)
      ctx.addIssue({ code: 'custom', path: ['to'], message: INSIGHT_MESSAGES.overviewTooLong });
  });
export type OverviewQuery = z.infer<typeof overviewQuerySchema>;

export const COMPARISON_MODES = ['PLANTS', 'DATES'] as const;

/** Plant Comparison: the same date across plants, or several dates (≤ 31) on one plant. */
export const comparisonQuerySchema = z
  .object({
    mode: z.enum(COMPARISON_MODES).default('PLANTS'),
    date: pastDate,
    plantId: z.uuid().optional(),
    from: pastDate,
    to: pastDate,
  })
  .superRefine((v, ctx) => {
    if (v.mode !== 'DATES') return;
    if (!v.plantId)
      ctx.addIssue({ code: 'custom', path: ['plantId'], message: INSIGHT_MESSAGES.plantRequired });
    if (v.from && v.to && (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 > 30)
      ctx.addIssue({ code: 'custom', path: ['to'], message: INSIGHT_MESSAGES.rangeTooLong });
  });
export type ComparisonQuery = z.infer<typeof comparisonQuerySchema>;

// ───────────────────────────────────────────── Graphs (GR-0…GR-8, BTN-P9)

export const graphsQuerySchema = z.object({
  plantId: z.uuid({ error: INSIGHT_MESSAGES.plantRequired }),
  month: pastMonth,
});
export type GraphsQuery = z.infer<typeof graphsQuerySchema>;

/** Plant trends: the plants to compare (blank = every plant this login may open) and the last month. */
export const plantTrendsQuerySchema = z.object({
  plantIds: plantIdsFilterField(),
  month: pastMonth,
});
export type PlantTrendsQuery = z.infer<typeof plantTrendsQuerySchema>;
export const graphsExportSchema = graphsQuerySchema.extend({ format: z.enum(['xlsx', 'pdf']) });

/** GR-4 switch: production ÷ (shifts × hours per shift), Off by default (Admin). */
export const manHourSettingSchema = z
  .object({
    enabled: z.boolean(),
    hoursPerShift: z.number().min(1).max(24).nullable(),
  })
  .superRefine((v, ctx) => {
    if (v.enabled && v.hoursPerShift === null)
      ctx.addIssue({
        code: 'custom',
        path: ['hoursPerShift'],
        message: INSIGHT_MESSAGES.hoursRequired,
      });
  });
export type ManHourSetting = z.infer<typeof manHourSettingSchema>;

// ───────────────────────────────────────────── Command palette

export const searchQuerySchema = z.object({
  q: z.string().trim().min(2, INSIGHT_MESSAGES.searchTooShort).max(60),
});

/** Status words shown in downloads and search results (the screens use the same pills). */
export const REPORT_STATUS_TEXT = {
  DRAFT: 'Draft',
  PENDING: 'Pending',
  APPROVED: 'Approved',
  RETURNED: 'Returned',
} as const;

export const EXCEPTION_STATUS_TEXT = {
  COMPLETED: 'All clear',
  PENDING: 'Issue raised',
  PARTIAL: 'Draft',
  NOT_INITIATED: 'Not started',
} as const;

// ───────────────────────────────────────────── periods (pure; used by API and web)

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** `2026-10` → `Oct 2026` (chart axis). */
export function shortMonthLabel(month: IsoMonth): string {
  const [y, m] = month.split('-');
  return `${SHORT_MONTHS[Number(m) - 1] ?? ''} ${y ?? ''}`;
}

/** `2026-10-05` → `05-10` (chart axis; the table under it shows dd-mm-yyyy). */
export function shortDayLabel(date: IsoDate): string {
  return `${date.slice(8, 10)}-${date.slice(5, 7)}`;
}

export function addMonths(month: IsoMonth, n: number): IsoMonth {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  return `${String(Math.floor(idx / 12))}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** The `count` months ending with `month`, oldest first (Graphs trend window, D-125). */
export function monthsEnding(month: IsoMonth, count: number): IsoMonth[] {
  return Array.from({ length: count }, (_, i) => addMonths(month, i - count + 1));
}

/**
 * List windows for Daily / Monthly MIS and closed exceptions: current month plus the two
 * before it (first day of that month → today, India).
 */
export const LIST_WINDOW_MONTHS = 3;

export function lastThreeMonthsRange(today: IsoDate = istToday()): { from: IsoDate; to: IsoDate } {
  return {
    from: firstDayOfMonth(addMonths(monthOf(today), -(LIST_WINDOW_MONTHS - 1))),
    to: today,
  };
}

/**
 * Rolling 3-month window ending today (India): exact date 3 months ago (clamped to the
 * target month's last day) → today.
 */
export function lastExactThreeMonthsRange(today: IsoDate = istToday()): {
  from: IsoDate;
  to: IsoDate;
} {
  const targetMonth = addMonths(monthOf(today), -LIST_WINDOW_MONTHS);
  const maxDay = Number(lastDayOfMonth(targetMonth).slice(8, 10));
  const day = Math.min(Number(today.slice(8, 10)), maxDay);
  return {
    from: `${targetMonth}-${String(day).padStart(2, '0')}`,
    to: today,
  };
}

/** Earliest month key included in the three-month Monthly MIS window. */
export function lastThreeMonthsStartMonth(today: IsoDate = istToday()): IsoMonth {
  return addMonths(monthOf(today), -(LIST_WINDOW_MONTHS - 1));
}

/** Graphs trend charts cover the six months up to the chosen month. */
export const GRAPH_TREND_MONTHS = 6;

export interface PeriodBucket {
  label: string;
  from: IsoDate;
  to: IsoDate;
}

/**
 * Plant Performance buckets ending today (D-124): 7D and 30D one point per day, 90D one per
 * 7 days (13 points), 1Y one per calendar month (12 points, the first starting a year back).
 */
export function performanceBuckets(range: PerformanceRange, today: IsoDate): PeriodBucket[] {
  if (range === '7D' || range === '30D') {
    const n = range === '7D' ? 7 : 30;
    return Array.from({ length: n }, (_, i) => {
      const d = addDays(today, i - n + 1);
      return { label: shortDayLabel(d), from: d, to: d };
    });
  }
  if (range === '90D') {
    return Array.from({ length: 13 }, (_, i) => {
      const to = addDays(today, (i - 12) * 7);
      const from = addDays(to, -6);
      return { label: shortDayLabel(from), from, to };
    });
  }
  return monthsEnding(monthOf(today), 12).map((m) => {
    const last = lastDayOfMonth(m);
    return { label: shortMonthLabel(m), from: firstDayOfMonth(m), to: last < today ? last : today };
  });
}

/** Breakdown minutes on Management Review (MR-4, D-126) = mechanical + electrical loss totals. */
export function breakdownMinutes(
  mechanical: number | null,
  electrical: number | null,
): number | null {
  if (mechanical === null && electrical === null) return null;
  return (mechanical ?? 0) + (electrical ?? 0);
}
