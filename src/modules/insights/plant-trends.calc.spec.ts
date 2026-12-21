import { plantTrendMonths, weightedBands, type TrendDailyRow } from './plant-trends.calc';

const day = (
  d: string,
  zero: number | null,
  beyond: number | null,
  fills: number,
): TrendDailyRow => ({ day: d, zero, p50: null, p100: null, beyond, fills });

describe('weightedBands', () => {
  it('weights each day by the cylinders it filled', () => {
    const rows = [day('2026-05-01', 90, 1, 100), day('2026-05-02', 70, 3, 300)];
    expect(weightedBands(rows)).toEqual({ zero: 75, p50: null, p100: null, beyond: 2.5 });
  });

  it('leaves out days without fills or without a figure', () => {
    const rows = [day('2026-05-01', 80, null, 0), day('2026-05-02', null, null, 50)];
    expect(weightedBands(rows)).toEqual({ zero: null, p50: null, p100: null, beyond: null });
  });
});

describe('plantTrendMonths', () => {
  const months = ['2026-04', '2026-05'];

  it('keeps empty months as null and sums the fills of the month', () => {
    const out = plantTrendMonths(
      months,
      [
        {
          month: '2026-05',
          dieselDg: 120.5,
          dieselFireEngine: null,
          ebUnits: 4000,
          dgUnits: 10,
          caps: 3,
          seals: 4,
          oRings: null,
          valves: 1,
        },
      ],
      [day('2026-05-01', 90, 1, 100), day('2026-05-02', 70, 3, 300)],
    );
    expect(out[0]).toMatchObject({ month: '2026-04', dieselDg: null, zero: null, fills: 0 });
    expect(out[1]).toMatchObject({
      month: '2026-05',
      dieselDg: 120.5,
      ebUnits: 4000,
      caps: 3,
      oRings: null,
      zero: 75,
      fills: 400,
    });
  });
});
