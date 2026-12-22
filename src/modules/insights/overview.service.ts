import { Injectable } from '@nestjs/common';
import { plantFilterMany } from '../../common/access/plant-scope';
import { dayOf, isoDay } from '../../common/db/people-names';
import {
  addDays,
  daysBetween,
  firstDayOfMonth,
  istToday,
  monthOf,
  type OperationOverview,
  type OverviewQuery,
} from '../../shared';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import type { ResolvedAccess } from '../access/access.service';
import {
  averageByMonth,
  filedKey,
  filingByDay,
  monthsEndingAt,
  stockExtremes,
  withinFiftyPct,
} from './overview.calc';
import { REVIEW_NEED } from './review.service';

/** Months the monthly charts look back over (the month of the period's end is the last). */
const CHART_MONTHS = 6;
/** Plants listed under "most missed reports" and open exceptions. */
const LIST_SIZE = 5;

const num = (v: { toNumber(): number } | null): number | null => (v === null ? null : v.toNumber());

/**
 * Operation Summary charts (Management Review module): how well plants file Daily MIS, how
 * filling accuracy and stock moved, and which Daily Exceptions are still open. Read only, for
 * the plants this login may open Management Review on.
 */
@Injectable()
export class OverviewService {
  constructor(private readonly prisma: PrismaService) {}

  private asActor<T>(access: ResolvedAccess, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.runAs({ userId: access.userId, isAdmin: access.isAdmin }, fn);
  }

  async overview(access: ResolvedAccess, q: OverviewQuery): Promise<OperationOverview> {
    const scope = plantFilterMany(access, q.plantId, q.plantIds, REVIEW_NEED.view);
    const today = istToday();
    // Data runs to the period's end or today; a day's Daily MIS is not due until it has passed.
    const through = q.to < today ? q.to : today;
    const lastDue = addDays(today, -1);
    const end = q.to < lastDue ? q.to : lastDue;
    const months = monthsEndingAt(monthOf(through), CHART_MONTHS);
    const windowFrom = firstDayOfMonth(months[0] ?? monthOf(through));
    const readFrom = q.from < windowFrom ? q.from : windowFrom;
    const lastMonth = months[months.length - 1] ?? monthOf(through);

    return this.asActor(access, async (tx) => {
      const plants = await tx.plant.findMany({
        where: {
          deletedAt: null,
          status: 'WORKING',
          startDate: { lte: dayOf(through) },
          ...(scope.all ? {} : { id: { in: scope.plantIds } }),
        },
        select: { id: true, name: true, code: true, startDate: true },
        orderBy: { name: 'asc' },
      });
      const ids = plants.map((p) => p.id);
      const refOf = new Map(plants.map((p) => [p.id, { id: p.id, name: p.name, code: p.code }]));

      const [daily, reports, open, openTotal] = await Promise.all([
        tx.dailyMis.findMany({
          where: {
            plantId: { in: ids },
            status: { not: 'DRAFT' },
            reportDate: { gte: dayOf(readFrom), lte: dayOf(through) },
          },
          select: {
            plantId: true,
            reportDate: true,
            stockGainLoss: true,
            accuracyZero: true,
            accuracy50: true,
            accuracy100: true,
            accuracyBeyond100: true,
          },
        }),
        tx.dailyException.findMany({
          where: {
            plantId: { in: ids },
            status: { in: ['PENDING', 'COMPLETED'] },
            reportDate: { gte: dayOf(windowFrom), lte: dayOf(through) },
          },
          select: { reportDate: true, status: true },
        }),
        tx.dailyException.findMany({
          where: { plantId: { in: ids }, status: 'PENDING' },
          select: {
            id: true,
            plantId: true,
            reportDate: true,
            lines: {
              where: { answer: 'YES' },
              orderBy: { lineNo: 'asc' },
              take: 1,
              select: { lineNo: true },
            },
          },
          orderBy: [{ reportDate: 'asc' }, { createdAt: 'asc' }],
          take: LIST_SIZE,
        }),
        tx.dailyException.count({ where: { plantId: { in: ids }, status: 'PENDING' } }),
      ]);

      const filed = new Set(daily.map((d) => filedKey(d.plantId, isoDay(d.reportDate))));
      const { days, missed } = filingByDay(
        q.from,
        end,
        plants.map((p) => ({ id: p.id, start: isoDay(p.startDate) })),
        filed,
      );

      const accuracy = averageByMonth(
        months,
        daily.map((d) => ({
          month: monthOf(isoDay(d.reportDate)),
          pct: withinFiftyPct(
            num(d.accuracyZero),
            num(d.accuracy50),
            num(d.accuracy100),
            num(d.accuracyBeyond100),
          ),
        })),
      );

      const stockByPlant = new Map<string, number>();
      for (const d of daily) {
        if (monthOf(isoDay(d.reportDate)) !== lastMonth || d.stockGainLoss === null) continue;
        stockByPlant.set(
          d.plantId,
          (stockByPlant.get(d.plantId) ?? 0) + d.stockGainLoss.toNumber(),
        );
      }
      const stock = stockExtremes(
        [...stockByPlant.entries()].flatMap(([id, mt]) => {
          const plant = refOf.get(id);
          return plant ? [{ plant, mt: Math.round(mt * 1000) / 1000 }] : [];
        }),
      ).map((e) => ({ plant: e.plant, mt: e.mt.toFixed(3) }));

      const byMonth = new Map(months.map((m) => [m, { raised: 0, allClear: 0 }]));
      for (const r of reports) {
        const slot = byMonth.get(monthOf(isoDay(r.reportDate)));
        if (!slot) continue;
        if (r.status === 'PENDING') slot.raised += 1;
        else slot.allClear += 1;
      }

      return {
        from: q.from,
        to: q.to,
        plantCount: plants.length,
        filing: {
          days,
          missed: [...missed.entries()]
            .flatMap(([id, count]) => {
              const plant = refOf.get(id);
              return plant && count > 0 ? [{ plant, days: count }] : [];
            })
            .sort((a, b) => b.days - a.days || a.plant.name.localeCompare(b.plant.name))
            .slice(0, LIST_SIZE),
        },
        accuracy: { months: accuracy },
        stock: { month: lastMonth, plants: stock },
        exceptions: {
          months: months.map((month) => ({
            month,
            ...(byMonth.get(month) ?? { raised: 0, allClear: 0 }),
          })),
          open: open.flatMap((e) => {
            const plant = refOf.get(e.plantId);
            if (!plant) return [];
            const reportDate = isoDay(e.reportDate);
            return [
              {
                id: e.id,
                plant,
                reportDate,
                line: e.lines[0]?.lineNo ?? null,
                daysOpen: Math.max(0, daysBetween(reportDate, today)),
              },
            ];
          }),
          openTotal,
        },
      };
    });
  }
}
