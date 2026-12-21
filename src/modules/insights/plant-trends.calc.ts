import type { PlantTrendMonth } from '../../shared';

/** An approved Monthly MIS row, figures already as numbers. */
export interface TrendMonthlyRow {
  month: string;
  dieselDg: number | null;
  dieselFireEngine: number | null;
  ebUnits: number | null;
  dgUnits: number | null;
  caps: number | null;
  seals: number | null;
  oRings: number | null;
  valves: number | null;
}

/** An approved Daily MIS row: the filling bands (%) and how many cylinders were filled. */
export interface TrendDailyRow {
  day: string;
  zero: number | null;
  p50: number | null;
  p100: number | null;
  beyond: number | null;
  fills: number;
}

const round = (n: number, dp: number): number => {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
};

type Band = 'zero' | 'p50' | 'p100' | 'beyond';
const BANDS: readonly Band[] = ['zero', 'p50', 'p100', 'beyond'];

/**
 * Each band as a share of the month's cylinders: every day counts as much as the cylinders it
 * filled. A day without a figure for a band, or with no fills, is left out of that band.
 */
export function weightedBands(rows: readonly TrendDailyRow[]): Record<Band, number | null> {
  const out: Record<Band, number | null> = { zero: null, p50: null, p100: null, beyond: null };
  for (const band of BANDS) {
    let num = 0;
    let den = 0;
    for (const r of rows) {
      const pct = r[band];
      if (pct === null || r.fills <= 0) continue;
      num += pct * r.fills;
      den += r.fills;
    }
    out[band] = den === 0 ? null : round(num / den, 2);
  }
  return out;
}

/** One plant's figures for each month of the window, oldest first; empty months stay null. */
export function plantTrendMonths(
  months: readonly string[],
  monthly: readonly TrendMonthlyRow[],
  daily: readonly TrendDailyRow[],
): PlantTrendMonth[] {
  const monthlyOf = new Map(monthly.map((m) => [m.month, m]));
  return months.map((month) => {
    const m = monthlyOf.get(month);
    const days = daily.filter((d) => d.day.startsWith(month));
    return {
      month,
      dieselDg: m?.dieselDg ?? null,
      dieselFireEngine: m?.dieselFireEngine ?? null,
      ebUnits: m?.ebUnits ?? null,
      dgUnits: m?.dgUnits ?? null,
      caps: m?.caps ?? null,
      seals: m?.seals ?? null,
      oRings: m?.oRings ?? null,
      valves: m?.valves ?? null,
      ...weightedBands(days),
      fills: days.reduce((s, d) => s + Math.max(0, d.fills), 0),
    };
  });
}
