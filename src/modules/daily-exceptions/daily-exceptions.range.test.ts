import { dailyExceptionListRange } from './daily-exceptions.service';

const WINDOW = { from: '2026-09-30', to: '2026-12-31' };

describe('dailyExceptionListRange', () => {
  it('uses the last-3-months window when neither date is chosen', () => {
    expect(dailyExceptionListRange({}, WINDOW)).toEqual(WINDOW);
  });

  it('keeps the window start when only the End Date is chosen', () => {
    expect(dailyExceptionListRange({ to: '2026-12-19' }, WINDOW)).toEqual({
      from: '2026-09-30',
      to: '2026-12-19',
    });
  });

  it('keeps today as the End Date when only the Start Date is chosen', () => {
    expect(dailyExceptionListRange({ from: '2026-12-20' }, WINDOW)).toEqual({
      from: '2026-12-20',
      to: '2026-12-31',
    });
  });
});
