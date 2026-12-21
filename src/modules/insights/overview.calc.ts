import { addDays, type IsoDate, type IsoMonth } from '../../shared';

/** Bands entered below this total are an unfinished entry, not a measurement. */
export const ACCURACY_ENTERED_MIN = 90;

/** Plants kept on the stock chart: the biggest gains and the biggest losses. */
export const STOCK_EXTREMES = 3;

/**
 * Cylinders within ±50 g: nil variation plus the ±50 g band (the four bands are separate shares
 * of the day's fills). Null when nothing was entered or the entry is clearly unfinished.
 */
export function withinFiftyPct(
  zero: number | null,
  fifty: number | null,
  hundred: number | null,
  beyond: number | null,
): number | null {
  if (zero === null && fifty === null) return null;
  const z = zero ?? 0;
  const f = fifty ?? 0;
  if (z + f + (hundred ?? 0) + (beyond ?? 0) < ACCURACY_ENTERED_MIN) return null;
  return z + f;
}

/** `count` months ending at `last`, oldest first. */
export function monthsEndingAt(last: IsoMonth, count: number): IsoMonth[] {
  const year = Number(last.slice(0, 4));
  const month = Number(last.slice(5, 7));
  const out: IsoMonth[] = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(year, month - 1 - i, 1));
    out.push(`${String(d.getUTCFullYear())}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export interface FilingPlant {
  id: string;
  /** First day the plant runs (contract start). */
  start: IsoDate;
}

/** `plantId|yyyy-mm-dd` for each plant-day that has a Daily MIS filed. */
export const filedKey = (plantId: string, day: IsoDate): string => `${plantId}|${day}`;

/**
 * Per day: plants that filed out of the plants running that day. Also the days each plant missed.
 * A plant counts from its start date, so a new plant is not blamed for days before it began.
 */
export function filingByDay(
  from: IsoDate,
  to: IsoDate,
  plants: readonly FilingPlant[],
  filed: ReadonlySet<string>,
): { days: { date: IsoDate; filed: number; expected: number }[]; missed: Map<string, number> } {
  const days: { date: IsoDate; filed: number; expected: number }[] = [];
  const missed = new Map<string, number>();
  for (let d = from; d <= to; d = addDays(d, 1)) {
    let expected = 0;
    let done = 0;
    for (const p of plants) {
      if (p.start > d) continue;
      expected += 1;
      if (filed.has(filedKey(p.id, d))) done += 1;
      else missed.set(p.id, (missed.get(p.id) ?? 0) + 1);
    }
    days.push({ date: d, filed: done, expected });
  }
  return { days, missed };
}

/** Average of the usable values per month, one decimal; null for a month with none. */
export function averageByMonth(
  months: readonly IsoMonth[],
  values: readonly { month: IsoMonth; pct: number | null }[],
): { month: IsoMonth; pct: string | null }[] {
  return months.map((month) => {
    const used = values.filter((v) => v.month === month && v.pct !== null) as {
      pct: number;
    }[];
    if (used.length === 0) return { month, pct: null };
    const sum = used.reduce((s, v) => s + v.pct, 0);
    return { month, pct: (sum / used.length).toFixed(1) };
  });
}

/**
 * The plants worth showing on the stock chart: the biggest gains and the biggest losses
 * (zero is not worth a bar), largest first.
 */
export function stockExtremes<T extends { mt: number }>(
  entries: readonly T[],
  each: number = STOCK_EXTREMES,
): T[] {
  const nonZero = entries.filter((e) => e.mt !== 0);
  const byGain = [...nonZero].sort((a, b) => b.mt - a.mt);
  const gains = byGain.filter((e) => e.mt > 0).slice(0, each);
  const losses = byGain.filter((e) => e.mt < 0).slice(-each);
  return [...gains, ...losses];
}
