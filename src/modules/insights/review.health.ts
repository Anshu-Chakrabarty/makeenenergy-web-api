import type {
  BottlingPace,
  DailyHighlight,
  HealthReason,
  PaceStatus,
  PlantHealth,
  PlantHealthLevel,
  ReportStatus,
  ReviewPackRow,
} from '../../shared';

/**
 * Limits behind the Operation Summary health colours. Only the accuracy norm comes from the
 * contract; the rest are working limits the business can tune here. Red is kept for breaches of the
 * contract or of plant operation; gaps in paperwork stay amber so red keeps its meaning.
 */
export const HEALTH_LIMITS = {
  /** Tender norm: at least 95% of cylinders within ±50 g. */
  accuracyMinPct: 95,
  /** Day pack: minutes lost to mechanical + electrical breakdowns. */
  breakdownWatchMin: 60,
  breakdownAttentionMin: 180,
  /** Bottling this far below last year, with no target set, is worth a look. */
  yoyWatchPct: -10,
  /** Below this share of days filed, the year's bottling cannot be judged. */
  paceMinCoveragePct: 75,
} as const;

const RANK: Record<PlantHealthLevel, number> = {
  ATTENTION: 0,
  NO_REPORT: 1,
  WATCH: 2,
  ON_TRACK: 3,
};

const num = (v: string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const mt = (n: number): string => n.toFixed(3);

/** Financial-year-to-date bottling against the minimum / projected pace and last year. */
export function assessPace(i: {
  fy: string;
  asOf: string;
  elapsedDays: number;
  fyDays: number;
  /** Days with a filed Daily MIS, and the days they could have been filed on. */
  filedDays: number;
  expectedDays: number;
  bottledMt: number;
  lastYearMt: number;
  minimumMt: number | null;
  projectedMt: number | null;
}): BottlingPace {
  const fraction = i.fyDays > 0 ? Math.min(1, i.elapsedDays / i.fyDays) : 0;
  const minimum = i.minimumMt !== null && i.minimumMt > 0 ? i.minimumMt * fraction : null;
  const projected = i.projectedMt !== null && i.projectedMt > 0 ? i.projectedMt * fraction : null;
  const coverage = i.expectedDays > 0 ? (i.filedDays / i.expectedDays) * 100 : 100;
  const incomplete = coverage < HEALTH_LIMITS.paceMinCoveragePct;
  let status: PaceStatus = 'NO_TARGET';
  if (incomplete) status = 'INCOMPLETE';
  else if (minimum !== null && i.bottledMt < minimum) status = 'BEHIND_MINIMUM';
  else if (projected !== null && i.bottledMt < projected) status = 'BELOW_PROJECTED';
  else if (minimum !== null || projected !== null) status = 'ON_TRACK';
  return {
    fy: i.fy,
    asOf: i.asOf,
    elapsedPct: Math.round(fraction * 1000) / 10,
    bottledMt: mt(i.bottledMt),
    filedDays: i.filedDays,
    expectedDays: i.expectedDays,
    minimumToDateMt: minimum === null ? null : mt(minimum),
    projectedToDateMt: projected === null ? null : mt(projected),
    lastYearMt: i.lastYearMt > 0 ? mt(i.lastYearMt) : null,
    yoyPct:
      i.lastYearMt > 0 && !incomplete
        ? (((i.bottledMt - i.lastYearMt) / i.lastYearMt) * 100).toFixed(1)
        : null,
    status,
  };
}

export interface HealthInput {
  kind: 'DAY' | 'MONTH';
  status: ReportStatus | null;
  daily: DailyHighlight | null;
  exception: ReviewPackRow['exception'];
  lapse: ReviewPackRow['lapse'];
  pace: BottlingPace;
}

const plural = (n: number, word: string): string => `${String(n)} ${word}${n === 1 ? '' : 's'}`;

/**
 * One plant's health for the period: every signal that applies, and the worst of them as the
 * level. A plant that has not reported is its own level (grey), never green.
 */
export function assessPlant(i: HealthInput): PlantHealth {
  const reasons: HealthReason[] = [];
  const add = (area: HealthReason['area'], level: HealthReason['level'], text: string): void => {
    reasons.push({ area, level, text });
  };
  const label = i.kind === 'DAY' ? 'Daily MIS' : 'Monthly MIS';

  // Reporting
  if (i.status === null) add('REPORTING', 'NO_REPORT', `${label} not filed`);
  else if (i.status === 'RETURNED') add('REPORTING', 'WATCH', `${label} returned for correction`);
  const p = i.pace;
  if (p.status === 'INCOMPLETE')
    add(
      'REPORTING',
      'WATCH',
      `Daily MIS filed for ${String(p.filedDays)} of ${String(p.expectedDays)} days this year`,
    );

  // Daily Exception report
  const missed = i.lapse.month;
  if (missed > 0 || (i.kind === 'DAY' && i.exception.status === 'NOT_INITIATED')) {
    add(
      'EXCEPTION',
      'WATCH',
      missed > 0
        ? `Exception report missed on ${plural(missed, 'day')} this month`
        : 'Exception report not filed',
    );
  }
  if (i.exception.status === 'PARTIAL') add('EXCEPTION', 'WATCH', 'Exception report incomplete');
  if (i.exception.status === 'PENDING')
    add('EXCEPTION', 'WATCH', `Exception raised: ${i.exception.text}`);

  // Quality, stock and downtime from the Daily MIS figures
  const d = i.daily;
  const accuracy = num(d?.accuracyWithin50);
  if (accuracy !== null && accuracy > 0 && accuracy < HEALTH_LIMITS.accuracyMinPct) {
    add(
      'QUALITY',
      'ATTENTION',
      `Only ${accuracy.toFixed(1)}% of cylinders within ±50 g (norm ${String(HEALTH_LIMITS.accuracyMinPct)}%)`,
    );
  }
  const stock = num(d?.stockGainLoss);
  if (stock !== null && stock < 0)
    add('STOCK', 'WATCH', `Stock loss ${Math.abs(stock).toFixed(3)} MT`);
  const breakdown = d?.breakdownMinutes ?? null;
  if (i.kind === 'DAY' && breakdown !== null) {
    if (breakdown >= HEALTH_LIMITS.breakdownAttentionMin)
      add('RELIABILITY', 'ATTENTION', `Breakdown ${String(breakdown)} min`);
    else if (breakdown >= HEALTH_LIMITS.breakdownWatchMin)
      add('RELIABILITY', 'WATCH', `Breakdown ${String(breakdown)} min`);
  }

  // Throughput against the contract and last year
  const bottled = Number(p.bottledMt);
  const shortfall = (target: string | null): string => {
    const t = num(target);
    return t && t > 0 ? ((1 - bottled / t) * 100).toFixed(0) : '0';
  };
  if (p.status === 'BEHIND_MINIMUM')
    add('THROUGHPUT', 'ATTENTION', `Bottling ${shortfall(p.minimumToDateMt)}% below minimum pace`);
  else if (p.status === 'BELOW_PROJECTED')
    add('THROUGHPUT', 'WATCH', `Bottling ${shortfall(p.projectedToDateMt)}% below projected pace`);
  else if (p.status === 'NO_TARGET') {
    const yoy = num(p.yoyPct);
    if (yoy !== null && yoy <= HEALTH_LIMITS.yoyWatchPct)
      add('THROUGHPUT', 'WATCH', `Bottling ${Math.abs(yoy).toFixed(0)}% below last year`);
  }

  reasons.sort((a, b) => RANK[a.level] - RANK[b.level]);
  const level: PlantHealthLevel = reasons[0]?.level ?? 'ON_TRACK';
  return { level, reasons };
}
