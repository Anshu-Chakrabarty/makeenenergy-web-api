import type { DailyHighlight } from '../../shared';
import { assessPace, assessPlant, HEALTH_LIMITS, type HealthInput } from './review.health';

const calm: DailyHighlight = {
  stockGainLoss: '0.020',
  eldPct: '1.00',
  oldPct: '1.00',
  breakdownMinutes: 10,
  marketReturns: 0,
  accuracyZero: '90.00',
  accuracyWithin50: '97.00',
};

const pace = (over: Partial<Parameters<typeof assessPace>[0]> = {}) =>
  assessPace({
    fy: '2026-27',
    asOf: '2026-09-30',
    elapsedDays: 183,
    fyDays: 365,
    filedDays: 183,
    expectedDays: 183,
    bottledMt: 600,
    lastYearMt: 0,
    minimumMt: null,
    projectedMt: null,
    ...over,
  });

const input = (over: Partial<HealthInput> = {}): HealthInput => ({
  kind: 'DAY',
  status: 'APPROVED',
  daily: calm,
  exception: { text: 'Clean — no Yes line', status: 'COMPLETED', id: 'e1' },
  lapse: { day: 0, month: 0, year: 0 },
  pace: pace(),
  ...over,
});

describe('assessPace', () => {
  it('scales the yearly targets to the days gone by', () => {
    const p = pace({ minimumMt: 1000, projectedMt: 1400 });
    expect(p.elapsedPct).toBe(50.1);
    expect(Number(p.minimumToDateMt)).toBeCloseTo(501.37, 1);
    expect(Number(p.projectedToDateMt)).toBeCloseTo(701.92, 1);
  });

  it('is behind minimum, below projected or on track', () => {
    expect(pace({ minimumMt: 1400, projectedMt: 1800, bottledMt: 600 }).status).toBe(
      'BEHIND_MINIMUM',
    );
    expect(pace({ minimumMt: 1000, projectedMt: 1400, bottledMt: 600 }).status).toBe(
      'BELOW_PROJECTED',
    );
    expect(pace({ minimumMt: 1000, projectedMt: 1400, bottledMt: 800 }).status).toBe('ON_TRACK');
  });

  it('has no status without a target and reports the change on last year', () => {
    const p = pace({ bottledMt: 900, lastYearMt: 1000 });
    expect(p.status).toBe('NO_TARGET');
    expect(p.yoyPct).toBe('-10.0');
    expect(pace().yoyPct).toBeNull();
  });

  it('does not judge a year with too few filed days', () => {
    const p = pace({ filedDays: 100, minimumMt: 1400, bottledMt: 200, lastYearMt: 1000 });
    expect(p.status).toBe('INCOMPLETE');
    expect(p.yoyPct).toBeNull();
    expect(p.lastYearMt).toBe('1000.000');
  });
});

describe('assessPlant', () => {
  it('is on track when every figure is inside its limit', () => {
    expect(assessPlant(input())).toEqual({ level: 'ON_TRACK', reasons: [] });
  });

  it('keeps a plant that has not reported apart from healthy ones', () => {
    const h = assessPlant(input({ status: null, daily: null }));
    expect(h.level).toBe('NO_REPORT');
    expect(h.reasons[0]).toMatchObject({ area: 'REPORTING', text: 'Daily MIS not filed' });
    expect(assessPlant(input({ kind: 'MONTH', status: null, daily: null })).reasons[0]?.text).toBe(
      'Monthly MIS not filed',
    );
  });

  it('flags cylinders within ±50 g under the 95% tender norm as needing attention', () => {
    const h = assessPlant(input({ daily: { ...calm, accuracyWithin50: '92.10' } }));
    expect(h.level).toBe('ATTENTION');
    expect(h.reasons[0]?.text).toContain('92.1%');
    expect(assessPlant(input({ daily: { ...calm, accuracyWithin50: '0.00' } })).level).toBe(
      'ON_TRACK',
    );
    expect(assessPlant(input({ daily: { ...calm, accuracyWithin50: null } })).level).toBe(
      'ON_TRACK',
    );
  });

  it('puts a stock loss on watch but a stock gain is fine', () => {
    expect(assessPlant(input({ daily: { ...calm, stockGainLoss: '-0.120' } })).reasons).toEqual([
      { area: 'STOCK', level: 'WATCH', text: 'Stock loss 0.120 MT' },
    ]);
    expect(assessPlant(input({ daily: { ...calm, stockGainLoss: '0.500' } })).level).toBe(
      'ON_TRACK',
    );
  });

  it('grades a day breakdown, and ignores it on a month pack', () => {
    const at = (m: number, kind: 'DAY' | 'MONTH' = 'DAY') =>
      assessPlant(input({ kind, daily: { ...calm, breakdownMinutes: m } })).level;
    expect(at(HEALTH_LIMITS.breakdownWatchMin)).toBe('WATCH');
    expect(at(HEALTH_LIMITS.breakdownAttentionMin)).toBe('ATTENTION');
    expect(at(5000, 'MONTH')).toBe('ON_TRACK');
  });

  it('keeps missed exception reports amber, however many days', () => {
    const h = assessPlant(input({ lapse: { day: 1, month: 29, year: 90 } }));
    expect(h.level).toBe('WATCH');
    expect(h.reasons[0]?.text).toBe('Exception report missed on 29 days this month');
    expect(
      assessPlant(
        input({ exception: { text: 'report not submitted', status: 'NOT_INITIATED', id: null } }),
      ).reasons[0]?.text,
    ).toBe('Exception report not filed');
  });

  it('flags bottling behind the contract pace, or well under last year with no target', () => {
    const behind = assessPlant(
      input({ pace: pace({ minimumMt: 2000, projectedMt: 2400, bottledMt: 500 }) }),
    );
    expect(behind.level).toBe('ATTENTION');
    expect(behind.reasons[0]).toMatchObject({ area: 'THROUGHPUT' });
    const down = assessPlant(input({ pace: pace({ bottledMt: 800, lastYearMt: 1000 }) }));
    expect(down.reasons).toEqual([
      { area: 'THROUGHPUT', level: 'WATCH', text: 'Bottling 20% below last year' },
    ]);
  });

  it('reports thin filing instead of blaming the plant for low bottling', () => {
    const h = assessPlant(
      input({ pace: pace({ filedDays: 90, minimumMt: 2000, bottledMt: 100, lastYearMt: 1000 }) }),
    );
    expect(h.level).toBe('WATCH');
    expect(h.reasons).toEqual([
      {
        area: 'REPORTING',
        level: 'WATCH',
        text: 'Daily MIS filed for 90 of 183 days this year',
      },
    ]);
  });

  it('lists the worst signal first and lets a red one outrank a missing report', () => {
    const h = assessPlant(
      input({
        status: null,
        daily: null,
        pace: pace({ minimumMt: 2000, bottledMt: 100 }),
      }),
    );
    expect(h.level).toBe('ATTENTION');
    expect(h.reasons.map((r) => r.level)).toEqual(['ATTENTION', 'NO_REPORT']);
  });
});
