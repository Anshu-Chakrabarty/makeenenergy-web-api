import { dailyMisListRange } from './daily-mis.service';

const WINDOW = { from: '2026-09-30', to: '2026-12-31' };

describe('dailyMisListRange', () => {
  it('uses the last-3-months window when neither date is chosen', () => {
    expect(dailyMisListRange({}, WINDOW)).toEqual(WINDOW);
  });

  it('keeps the window start when only the End Date is chosen', () => {
    expect(dailyMisListRange({ to: '2026-12-19' }, WINDOW)).toEqual({
      from: '2026-09-30',
      to: '2026-12-19',
    });
  });

  it('keeps today as the End Date when only the Start Date is chosen', () => {
    expect(dailyMisListRange({ from: '2026-12-20' }, WINDOW)).toEqual({
      from: '2026-12-20',
      to: '2026-12-31',
    });
  });

  it('uses both chosen dates', () => {
    expect(dailyMisListRange({ from: '2026-11-01', to: '2026-12-19' }, WINDOW)).toEqual({
      from: '2026-11-01',
      to: '2026-12-19',
    });
  });
});
