import {
  averageByMonth,
  filedKey,
  filingByDay,
  monthsEndingAt,
  stockExtremes,
  withinFiftyPct,
} from './overview.calc';

describe('withinFiftyPct', () => {
  it('adds nil variation and the ±50 g band', () => {
    expect(withinFiftyPct(80, 16, 3, 1)).toBe(96);
  });

  it('is null when nothing was entered or the bands are unfinished', () => {
    expect(withinFiftyPct(null, null, null, null)).toBeNull();
    expect(withinFiftyPct(40, 20, 5, 1)).toBeNull();
  });
});

describe('monthsEndingAt', () => {
  it('lists the months oldest first across a year end', () => {
    expect(monthsEndingAt('2026-02', 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });
});

describe('filingByDay', () => {
  const plants = [
    { id: 'a', start: '2026-01-01' },
    { id: 'b', start: '2026-01-02' },
  ];

  it('counts filers per day and the days each plant missed', () => {
    const filed = new Set([
      filedKey('a', '2026-01-01'),
      filedKey('a', '2026-01-02'),
      filedKey('b', '2026-01-02'),
    ]);
    const { days, missed } = filingByDay('2026-01-01', '2026-01-03', plants, filed);
    expect(days).toEqual([
      { date: '2026-01-01', filed: 1, expected: 1 },
      { date: '2026-01-02', filed: 2, expected: 2 },
      { date: '2026-01-03', filed: 0, expected: 2 },
    ]);
    expect(missed.get('a')).toBe(1);
    expect(missed.get('b')).toBe(1);
  });

  it('does not blame a plant for days before it started', () => {
    const { missed } = filingByDay('2026-01-01', '2026-01-01', plants, new Set());
    expect(missed.get('b')).toBeUndefined();
  });

  it('is empty when the period ends before it starts', () => {
    expect(filingByDay('2026-01-05', '2026-01-04', plants, new Set()).days).toEqual([]);
  });
});

describe('averageByMonth', () => {
  it('averages usable values and leaves a month with none empty', () => {
    expect(
      averageByMonth(
        ['2026-01', '2026-02'],
        [
          { month: '2026-01', pct: 90 },
          { month: '2026-01', pct: 92 },
          { month: '2026-01', pct: null },
        ],
      ),
    ).toEqual([
      { month: '2026-01', pct: '91.0' },
      { month: '2026-02', pct: null },
    ]);
  });
});

describe('stockExtremes', () => {
  const entry = (name: string, mt: number) => ({ name, mt });

  it('keeps the biggest gains and losses, largest first, and drops zero', () => {
    const out = stockExtremes(
      [
        entry('a', 9),
        entry('b', 4),
        entry('c', 2),
        entry('d', 1),
        entry('e', 0),
        entry('f', -1),
        entry('g', -3),
        entry('h', -2),
        entry('i', -5),
      ],
      2,
    );
    expect(out.map((e) => e.name)).toEqual(['a', 'b', 'g', 'i']);
  });

  it('shows only gains when nothing lost stock', () => {
    expect(stockExtremes([entry('a', 1)], 3).map((e) => e.name)).toEqual(['a']);
  });
});
