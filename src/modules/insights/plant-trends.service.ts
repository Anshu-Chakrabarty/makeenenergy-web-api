import { Injectable } from '@nestjs/common';
import { plantFilterMany } from '../../common/access/plant-scope';
import { dayOf, isoDay } from '../../common/db/people-names';
import {
  GRAPH_TREND_MONTHS,
  firstDayOfMonth,
  lastDayOfMonth,
  monthsEnding,
  type PlantTrends,
  type PlantTrendsQuery,
} from '../../shared';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import type { ResolvedAccess } from '../access/access.service';
import { defaultMonth } from '../monthly-mis/monthly-mis.service';
import { GRAPHS_NEED } from './graphs.service';
import { plantTrendMonths, type TrendDailyRow, type TrendMonthlyRow } from './plant-trends.calc';

/** A saved figure as a plain number (Prisma Decimals, ints and null all appear). */
function figure(v: unknown): number | null {
  const n =
    typeof v === 'number'
      ? v
      : v instanceof Prisma.Decimal
        ? v.toNumber()
        : typeof v === 'string' && v.trim() !== ''
          ? Number(v)
          : NaN;
  return Number.isFinite(n) ? n : null;
}

/**
 * Plant trends (Graphs module): the monthly diesel, power, spare-part and filling-accuracy
 * figures of one, several or all plants side by side, from Approved Daily and Monthly MIS only.
 * Read only, for the plants this login may open Graphs on.
 */
@Injectable()
export class PlantTrendsService {
  constructor(private readonly prisma: PrismaService) {}

  private asActor<T>(access: ResolvedAccess, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.runAs({ userId: access.userId, isAdmin: access.isAdmin }, fn);
  }

  async trends(access: ResolvedAccess, q: PlantTrendsQuery): Promise<PlantTrends> {
    const scope = plantFilterMany(access, undefined, q.plantIds, GRAPHS_NEED.view);
    const month = q.month ?? defaultMonth();
    const months = monthsEnding(month, GRAPH_TREND_MONTHS);
    const first = months[0] ?? month;

    return this.asActor(access, async (tx) => {
      const plants = await tx.plant.findMany({
        where: { deletedAt: null, ...(scope.all ? {} : { id: { in: scope.plantIds } }) },
        select: { id: true, name: true, code: true },
        orderBy: { name: 'asc' },
      });
      const ids = plants.map((p) => p.id);
      const [monthly, daily] = await Promise.all([
        tx.monthlyMis.findMany({
          where: {
            plantId: { in: ids },
            status: 'APPROVED',
            month: { gte: dayOf(firstDayOfMonth(first)), lte: dayOf(firstDayOfMonth(month)) },
          },
          select: {
            plantId: true,
            month: true,
            dieselDg: true,
            dieselFireEngine: true,
            ebUnits: true,
            dgUnits: true,
            capsUsedPct: true,
            sealsUsedPct: true,
            oRingsReplacedPct: true,
            valvesReplacedPct: true,
          },
        }),
        tx.dailyMis.findMany({
          where: {
            plantId: { in: ids },
            status: 'APPROVED',
            reportDate: { gte: dayOf(firstDayOfMonth(first)), lte: dayOf(lastDayOfMonth(month)) },
          },
          select: {
            plantId: true,
            reportDate: true,
            accuracyZero: true,
            accuracy50: true,
            accuracy100: true,
            accuracyBeyond100: true,
            cylFilled142: true,
            cylFilled19: true,
            cylFilledOther: true,
          },
        }),
      ]);

      const monthlyBy = new Map<string, TrendMonthlyRow[]>();
      for (const m of monthly) {
        const rows = monthlyBy.get(m.plantId) ?? [];
        rows.push({
          month: isoDay(m.month).slice(0, 7),
          dieselDg: figure(m.dieselDg),
          dieselFireEngine: figure(m.dieselFireEngine),
          ebUnits: figure(m.ebUnits),
          dgUnits: figure(m.dgUnits),
          caps: figure(m.capsUsedPct),
          seals: figure(m.sealsUsedPct),
          oRings: figure(m.oRingsReplacedPct),
          valves: figure(m.valvesReplacedPct),
        });
        monthlyBy.set(m.plantId, rows);
      }
      const dailyBy = new Map<string, TrendDailyRow[]>();
      for (const d of daily) {
        const rows = dailyBy.get(d.plantId) ?? [];
        rows.push({
          day: isoDay(d.reportDate),
          zero: figure(d.accuracyZero),
          p50: figure(d.accuracy50),
          p100: figure(d.accuracy100),
          beyond: figure(d.accuracyBeyond100),
          fills:
            (figure(d.cylFilled142) ?? 0) +
            (figure(d.cylFilled19) ?? 0) +
            (figure(d.cylFilledOther) ?? 0),
        });
        dailyBy.set(d.plantId, rows);
      }

      return {
        month,
        months,
        plants: plants.map((p) => ({
          plant: { id: p.id, name: p.name, code: p.code },
          months: plantTrendMonths(months, monthlyBy.get(p.id) ?? [], dailyBy.get(p.id) ?? []),
        })),
      };
    });
  }
}
