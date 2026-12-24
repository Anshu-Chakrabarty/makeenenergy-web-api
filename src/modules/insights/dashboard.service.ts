import { Injectable } from '@nestjs/common';
import {
  assertPlant,
  canOnPlant,
  plantScope,
  type PlantNeed,
  type PlantScope,
} from '../../common/access/plant-scope';
import { readLicenceSettings } from '../../common/db/licence-settings';
import { isoDay, isoDayOrNull, namesOf } from '../../common/db/people-names';
import { Prisma } from '../../generated/prisma/client';
import {
  addDays,
  daysBetween,
  effectiveTargetDate,
  financialYearOf,
  financialYearRange,
  firstDayOfMonth,
  hoursBetween,
  istToday,
  waitingDays,
  lastDayOfMonth,
  isLicenceExpiredVisible,
  LICENCE_STATUS_RANK,
  licenceStatus,
  monthOf,
  observationUrgency,
  performanceBuckets,
  type DashboardAuditRow,
  type DashboardCards,
  type DashboardExceptionRow,
  type DashboardLicenceRow,
  type DashboardModule,
  type DashboardPendingRow,
  type DashboardPlantLoad,
  type DashboardQuery,
  type DashboardView,
  type Module,
  type PerformanceRange,
  type PlantPerformance,
} from '../../shared';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import type { ResolvedAccess } from '../access/access.service';

const view = (module: Module): PlantNeed => ({ module, capability: 'VIEW' });
const DASHBOARD = view('DASHBOARD');

/** Rows shown in each Dashboard table; the cards always count every row. */
export const DASHBOARD_TABLE_ROWS = 50;

const dateOf = (v: string): Date => new Date(`${v}T00:00:00.000Z`);
/** Hours rounded to one decimal (D-30), as on the approval queue. */
const waiting = (from: Date, to: Date): number => Math.round(hoursBetween(from, to) * 10) / 10;

/** The period a Dashboard search covers (D-122); null = everything still waiting. */
export interface DashboardPeriod {
  /** Daily MIS and Daily Exception report dates. */
  from: string;
  to: string;
  /** Monthly MIS months (1st of month). */
  monthFrom: string;
  monthTo: string;
}

export function dashboardPeriod(q: { date?: string; month?: string }): DashboardPeriod | null {
  if (q.date) {
    const m = firstDayOfMonth(monthOf(q.date));
    return { from: q.date, to: q.date, monthFrom: m, monthTo: m };
  }
  if (q.month) {
    const m = firstDayOfMonth(q.month);
    return { from: m, to: lastDayOfMonth(q.month), monthFrom: m, monthTo: m };
  }
  return null;
}

const plantIn = (scope: PlantScope): { plantId?: { in: string[] } } =>
  scope.all ? {} : { plantId: { in: scope.plantIds } };
const ids = (scope: PlantScope): string[] | null => (scope.all ? null : scope.plantIds);

const shows = (selected: DashboardModule, ...modules: DashboardModule[]): boolean =>
  selected === 'ALL' || modules.includes(selected);

/**
 * Dashboard (spec “Dashboard”, DASH-1…10). One layout for every role: each card and table counts
 * only the plants assigned to the login (Admin all) and only modules not Hidden for its role on
 * that plant (CARD-0, DASH-9). Nothing here is stored; every number comes from the saved rows.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  private asActor<T>(access: ResolvedAccess, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.runAs({ userId: access.userId, isAdmin: access.isAdmin }, fn);
  }

  /**
   * Plants a module counts on: the chosen plant if the role there may view the module, otherwise
   * every plant where it may. Null = the module is Hidden everywhere for this login.
   */
  moduleScope(access: ResolvedAccess, module: Module, plantId?: string): PlantScope | null {
    if (plantId !== undefined)
      return canOnPlant(access, plantId, view(module)) ? { all: false, plantIds: [plantId] } : null;
    const s = plantScope(access, view(module));
    return s.all || s.plantIds.length > 0 ? s : null;
  }

  /** Scopes and period for one Dashboard filter set (shared by section routes). */
  private dashCtx(access: ResolvedAccess, q: DashboardQuery) {
    if (q.plantId !== undefined) assertPlant(access, q.plantId, DASHBOARD);
    const period = dashboardPeriod(q);
    const scope = (m: Module): PlantScope | null => this.moduleScope(access, m, q.plantId);
    const daily = shows(q.module, 'DAILY_MIS') ? scope('DAILY_MIS') : null;
    const monthly = shows(q.module, 'MONTHLY_MIS') ? scope('MONTHLY_MIS') : null;
    const exceptions = shows(q.module, 'DAILY_EXCEPTIONS') ? scope('DAILY_EXCEPTIONS') : null;
    const licences = shows(q.module, 'LICENCES') ? scope('LICENCES') : null;
    // D-142: Audit overdue is its own card on the full dashboard too (D-123 showed it only for
    // Module = Audit).
    const audit = shows(q.module, 'AUDIT') ? scope('AUDIT') : null;
    const notInitiatedDate = q.date ?? istToday();
    // Not initiated looks at both Daily MIS and Daily Exception (D-18): shown when either is.
    const reportsVisible =
      shows(q.module, 'DAILY_MIS', 'DAILY_EXCEPTIONS') &&
      (scope('DAILY_MIS') !== null || scope('DAILY_EXCEPTIONS') !== null);
    return {
      access,
      plantId: q.plantId,
      period,
      daily,
      monthly,
      exceptions,
      licences,
      audit,
      notInitiatedDate,
      reportsVisible,
    };
  }

  async cards(access: ResolvedAccess, q: DashboardQuery): Promise<DashboardCards> {
    const ctx = this.dashCtx(access, q);
    return this.asActor(access, async (tx) => {
      const [lic, obs, dailyPending, monthlyPending, openExceptionCounts, notInitiatedCount] =
        await Promise.all([
          ctx.licences ? this.licenceRows(tx, ctx.licences) : Promise.resolve(null),
          ctx.audit ? this.auditOverdueRows(tx, ctx.audit) : Promise.resolve(null),
          ctx.daily ? this.dailyPendingCount(tx, ctx.daily, ctx.period) : Promise.resolve(0),
          ctx.monthly ? this.monthlyPendingCount(tx, ctx.monthly, ctx.period) : Promise.resolve(0),
          ctx.exceptions
            ? this.openExceptionCounts(tx, ctx.exceptions, ctx.period)
            : Promise.resolve(null),
          ctx.reportsVisible
            ? this.notInitiated(
                tx,
                ctx.exceptions ??
                  (ctx.plantId !== undefined
                    ? { all: false, plantIds: [ctx.plantId] }
                    : plantScope(access, DASHBOARD)),
                ctx.notInitiatedDate,
              )
            : Promise.resolve(null),
        ]);
      return {
        waiting:
          ctx.daily || ctx.monthly
            ? { daily: dailyPending, monthly: monthlyPending }
            : null,
        openExceptions: openExceptionCounts,
        licences: lic
          ? {
              due: lic.filter((r) => r.status === 'DUE').length,
              expired: lic.filter((r) => r.status === 'EXPIRED').length,
            }
          : null,
        auditOverdue: obs ? obs.length : null,
        notInitiated: notInitiatedCount,
        notInitiatedDate: ctx.notInitiatedDate,
      };
    });
  }

  async pendingRows(
    access: ResolvedAccess,
    q: DashboardQuery,
  ): Promise<DashboardPendingRow[] | null> {
    const ctx = this.dashCtx(access, q);
    if (!ctx.daily && !ctx.monthly) return null;
    return this.asActor(access, (tx) =>
      this.pending(tx, access, ctx.daily, ctx.monthly, ctx.period),
    );
  }

  async exceptionRows(
    access: ResolvedAccess,
    q: DashboardQuery,
  ): Promise<DashboardExceptionRow[] | null> {
    const ctx = this.dashCtx(access, q);
    if (!ctx.exceptions) return null;
    return this.asActor(access, (tx) => this.openExceptions(tx, ctx.exceptions!, ctx.period));
  }

  async licenceTable(
    access: ResolvedAccess,
    q: DashboardQuery,
  ): Promise<DashboardLicenceRow[] | null> {
    const ctx = this.dashCtx(access, q);
    if (!ctx.licences) return null;
    return this.asActor(access, async (tx) => {
      const lic = await this.licenceRows(tx, ctx.licences!);
      return lic.slice(0, DASHBOARD_TABLE_ROWS);
    });
  }

  async auditTable(access: ResolvedAccess, q: DashboardQuery): Promise<DashboardAuditRow[] | null> {
    const ctx = this.dashCtx(access, q);
    if (!ctx.audit) return null;
    return this.asActor(access, async (tx) => {
      const obs = await this.auditOverdueRows(tx, ctx.audit!);
      return obs.slice(0, DASHBOARD_TABLE_ROWS);
    });
  }

  async plantLoad(access: ResolvedAccess, q: DashboardQuery): Promise<DashboardPlantLoad[]> {
    const ctx = this.dashCtx(access, q);
    return this.asActor(access, async (tx) => {
      const [lic, obs] = await Promise.all([
        ctx.licences ? this.licenceRows(tx, ctx.licences) : Promise.resolve(null),
        ctx.audit ? this.auditOverdueRows(tx, ctx.audit) : Promise.resolve(null),
      ]);
      return this.byPlant(tx, {
        daily: ctx.daily,
        monthly: ctx.monthly,
        exceptions: ctx.exceptions,
        period: ctx.period,
        lic,
        obs,
      });
    });
  }

  /** Full board for export / warm reads — section methods run together. */
  async view(access: ResolvedAccess, q: DashboardQuery): Promise<DashboardView> {
    const [cards, pending, openExceptions, licences, auditOverdue, byPlant] = await Promise.all([
      this.cards(access, q),
      this.pendingRows(access, q),
      this.exceptionRows(access, q),
      this.licenceTable(access, q),
      this.auditTable(access, q),
      this.plantLoad(access, q),
    ]);
    return { cards, pending, openExceptions, licences, auditOverdue, byPlant };
  }

  /**
   * D-142: open work per plant for the bar chart, with the same rules as the cards — Pending
   * Daily + Monthly MIS, Pending exceptions (the card's number), licences Due or Expired, audit
   * observations overdue. A series is null when its card is left out.
   */
  private async byPlant(
    tx: Tx,
    p: {
      daily: PlantScope | null;
      monthly: PlantScope | null;
      exceptions: PlantScope | null;
      period: DashboardPeriod | null;
      lic: DashboardLicenceRow[] | null;
      obs: DashboardAuditRow[] | null;
    },
  ): Promise<DashboardPlantLoad[]> {
    const [d, m, x] = await Promise.all([
      p.daily
        ? tx.dailyMis.groupBy({
            by: ['plantId'],
            where: this.dailyWhere(p.daily, p.period),
            _count: { _all: true },
          })
        : [],
      p.monthly
        ? tx.monthlyMis.groupBy({
            by: ['plantId'],
            where: this.monthlyWhere(p.monthly, p.period),
            _count: { _all: true },
          })
        : [],
      p.exceptions
        ? tx.dailyException.groupBy({
            by: ['plantId'],
            where: { ...this.exceptionWhere(p.exceptions, p.period), status: 'PENDING' },
            _count: { _all: true },
          })
        : [],
    ]);
    const waitingOn = p.daily !== null || p.monthly !== null;
    const loads = new Map<
      string,
      { waiting: number; exceptions: number; licences: number; audit: number }
    >();
    const add = (
      plantId: string,
      key: 'waiting' | 'exceptions' | 'licences' | 'audit',
      n: number,
    ): void => {
      const row = loads.get(plantId) ?? { waiting: 0, exceptions: 0, licences: 0, audit: 0 };
      row[key] += n;
      loads.set(plantId, row);
    };
    for (const r of d) add(r.plantId, 'waiting', r._count._all);
    for (const r of m) add(r.plantId, 'waiting', r._count._all);
    for (const r of x) add(r.plantId, 'exceptions', r._count._all);
    for (const r of p.lic ?? []) add(r.plant.id, 'licences', 1);
    for (const r of p.obs ?? []) add(r.plant.id, 'audit', 1);
    if (loads.size === 0) return [];
    const plants = await tx.plant.findMany({
      where: { id: { in: [...loads.keys()] }, deletedAt: null },
      select: { id: true, name: true, code: true },
    });
    const total = (r: { waiting: number; exceptions: number; licences: number; audit: number }) =>
      r.waiting + r.exceptions + r.licences + r.audit;
    return plants
      .map((plant) => {
        const r = loads.get(plant.id) ?? { waiting: 0, exceptions: 0, licences: 0, audit: 0 };
        return {
          plant,
          sum: total(r),
          load: {
            plant,
            waiting: waitingOn ? r.waiting : null,
            exceptions: p.exceptions ? r.exceptions : null,
            licences: p.lic ? r.licences : null,
            audit: p.obs ? r.audit : null,
          },
        };
      })
      .filter((r) => r.sum > 0)
      .sort((a, b) => b.sum - a.sum || a.plant.name.localeCompare(b.plant.name))
      .map((r) => r.load);
  }

  private dailyWhere(scope: PlantScope, period: DashboardPeriod | null): Prisma.DailyMisWhereInput {
    return {
      status: 'PENDING',
      plant: { deletedAt: null },
      ...plantIn(scope),
      ...(period ? { reportDate: { gte: dateOf(period.from), lte: dateOf(period.to) } } : {}),
    };
  }

  private monthlyWhere(
    scope: PlantScope,
    period: DashboardPeriod | null,
  ): Prisma.MonthlyMisWhereInput {
    return {
      status: 'PENDING',
      plant: { deletedAt: null },
      ...plantIn(scope),
      month: {
        gte: dateOf(period && period.monthFrom > '2024-04-01' ? period.monthFrom : '2024-04-01'),
        ...(period ? { lte: dateOf(period.monthTo) } : {}),
      },
    };
  }

  private exceptionWhere(
    scope: PlantScope,
    period: DashboardPeriod | null,
  ): Prisma.DailyExceptionWhereInput {
    return {
      status: { in: ['PENDING', 'PARTIAL'] },
      plant: { deletedAt: null },
      ...plantIn(scope),
      ...(period ? { reportDate: { gte: dateOf(period.from), lte: dateOf(period.to) } } : {}),
    };
  }

  private dailyPendingCount(
    tx: Tx,
    scope: PlantScope,
    period: DashboardPeriod | null,
  ): Promise<number> {
    return tx.dailyMis.count({ where: this.dailyWhere(scope, period) });
  }

  private monthlyPendingCount(
    tx: Tx,
    scope: PlantScope,
    period: DashboardPeriod | null,
  ): Promise<number> {
    return tx.monthlyMis.count({ where: this.monthlyWhere(scope, period) });
  }

  /** DASH-2 / D-19: open = Pending or Partial. */
  private async openExceptionCounts(
    tx: Tx,
    scope: PlantScope,
    period: DashboardPeriod | null,
  ): Promise<{ pending: number; partial: number }> {
    const where = this.exceptionWhere(scope, period);
    const [pending, partial] = await Promise.all([
      tx.dailyException.count({ where: { ...where, status: 'PENDING' } }),
      tx.dailyException.count({ where: { ...where, status: 'PARTIAL' } }),
    ]);
    return { pending, partial };
  }

  /**
   * DASH-3: statutory licences Due or still-visible Expired today (status from the shared rule,
   * never stored). Expired rows use the same visibility window as the License list. Expired first
   * (longest ago first), then Due (soonest first). The card counts all of them.
   * The database narrows to Due/Expired candidates first so the page never loads every licence.
   */
  private async licenceRows(tx: Tx, scope: PlantScope): Promise<DashboardLicenceRow[]> {
    const plantIds = ids(scope);
    if (plantIds !== null && plantIds.length === 0) return [];
    const today = istToday();
    const settings = await readLicenceSettings(tx);
    const dueDays = settings.dueRemindBeforeDays;
    const expiredVisibleDays = settings.expiredVisibleDays;
    const candidates = await tx.$queryRaw<{ id: string }[]>`
      SELECT l.id
        FROM licences l
        JOIN plants p ON p.id = l.plant_id AND p.deleted_at IS NULL
       WHERE l.category::text = 'STATUTORY'
         AND l.frequency::text <> 'NA'
         AND l.start_date IS NOT NULL
         AND l.end_date IS NOT NULL
         AND ${today}::date >= (l.end_date - ${dueDays}::integer)
         AND (${plantIds}::uuid[] IS NULL OR l.plant_id = ANY(${plantIds}::uuid[]))`;
    if (candidates.length === 0) return [];
    const rows = await tx.licence.findMany({
      where: { id: { in: candidates.map((c) => c.id) } },
      select: {
        id: true,
        licenceType: true,
        frequency: true,
        startDate: true,
        endDate: true,
        remindBeforeDays: true,
        item: { select: { title: true } },
        plant: { select: { id: true, name: true, code: true } },
      },
    });
    const out: DashboardLicenceRow[] = [];
    for (const r of rows) {
      const endDate = isoDayOrNull(r.endDate);
      const s = licenceStatus(
        {
          frequency: r.frequency,
          startDate: isoDayOrNull(r.startDate),
          endDate,
          remindBeforeDays: dueDays,
        },
        today,
      );
      if ((s !== 'DUE' && s !== 'EXPIRED') || endDate === null) continue;
      if (s === 'EXPIRED' && !isLicenceExpiredVisible(endDate, today, expiredVisibleDays)) continue;
      out.push({
        id: r.id,
        plant: r.plant,
        licenceType: r.licenceType,
        title: r.item.title,
        endDate,
        status: s,
        days: s === 'EXPIRED' ? daysBetween(endDate, today) : daysBetween(today, endDate),
      });
    }
    const rank = (r: DashboardLicenceRow): number => (r.status === 'EXPIRED' ? -r.days : r.days);
    return out.sort(
      (a, b) =>
        LICENCE_STATUS_RANK[a.status] - LICENCE_STATUS_RANK[b.status] ||
        rank(a) - rank(b) ||
        a.plant.name.localeCompare(b.plant.name),
    );
  }

  /**
   * Audit observations past their (revised) target date (D-123, D-142), oldest first. The card
   * counts all of them.
   */
  private async auditOverdueRows(tx: Tx, scope: PlantScope): Promise<DashboardAuditRow[]> {
    const today = istToday();
    const rows = await tx.auditObservation.findMany({
      where: { status: 'PENDING', audit: { plant: { deletedAt: null } }, ...plantIn(scope) },
      select: {
        id: true,
        auditId: true,
        observationCode: true,
        observation: true,
        status: true,
        targetDate: true,
        revisedTargetDate: true,
        audit: {
          select: { auditType: true, plant: { select: { id: true, name: true, code: true } } },
        },
      },
    });
    const out: DashboardAuditRow[] = [];
    for (const o of rows) {
      const dates = {
        targetDate: isoDayOrNull(o.targetDate),
        revisedTargetDate: isoDayOrNull(o.revisedTargetDate),
      };
      const target = effectiveTargetDate(dates);
      if (
        target === null ||
        observationUrgency({ status: o.status, ...dates }, today) !== 'OVERDUE'
      )
        continue;
      out.push({
        id: o.id,
        auditId: o.auditId,
        observationCode: o.observationCode,
        plant: o.audit.plant,
        auditType: o.audit.auditType,
        targetDate: target,
        overdueDays: daysBetween(target, today),
        observation: o.observation,
      });
    }
    return out.sort(
      (a, b) => b.overdueDays - a.overdueDays || a.observationCode.localeCompare(b.observationCode),
    );
  }

  /**
   * DASH-4: WORKING plants (started by that day) with no Daily Exception row for the day.
   * Same plant-days as the Exceptions list filtered to Not Initiated.
   */
  private async notInitiated(tx: Tx, scope: PlantScope, day: string): Promise<number> {
    const list = ids(scope);
    if (list !== null && list.length === 0) return 0;
    const on = day < istToday() ? day : istToday();
    const rows = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`
      SELECT count(*)::int AS n FROM plants p
       WHERE p.deleted_at IS NULL AND p.status = 'WORKING' AND p.start_date <= ${on}::date
         AND (${list}::uuid[] IS NULL OR p.id = ANY(${list}::uuid[]))
         AND NOT EXISTS (SELECT 1 FROM daily_exceptions e WHERE e.plant_id = p.id AND e.report_date = ${on}::date)`);
    return rows[0]?.n ?? 0;
  }

  /** DASH-5: Pending Daily and Monthly rows, newest first, with Approve / Return per plant role. */
  private async pending(
    tx: Tx,
    access: ResolvedAccess,
    daily: PlantScope | null,
    monthly: PlantScope | null,
    period: DashboardPeriod | null,
  ): Promise<DashboardPendingRow[]> {
    const select = {
      id: true,
      enteredById: true,
      createdAt: true,
      updatedAt: true,
      version: true,
      plant: { select: { id: true, name: true, code: true } },
    } as const;
    const [d, m] = await Promise.all([
      daily
        ? tx.dailyMis.findMany({
            where: this.dailyWhere(daily, period),
            select: { ...select, reportDate: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: DASHBOARD_TABLE_ROWS,
          })
        : [],
      monthly
        ? tx.monthlyMis.findMany({
            where: this.monthlyWhere(monthly, period),
            select: { ...select, month: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: DASHBOARD_TABLE_ROWS,
          })
        : [],
    ]);
    const names = await namesOf(
      tx,
      [...d, ...m].map((r) => r.enteredById),
    );
    const now = new Date();
    const can = (module: 'DAILY_MIS' | 'MONTHLY_MIS', plantId: string) => ({
      approve: canOnPlant(access, plantId, { module, capability: 'APPROVE' }),
      return: canOnPlant(access, plantId, { module, capability: 'APPROVE', action: 'RETURN' }),
    });
    const rows = [
      ...d.map((r) => ({
        at: r.createdAt,
        row: {
          id: r.id,
          module: 'DAILY_MIS' as const,
          plant: r.plant,
          period: isoDay(r.reportDate),
          enteredBy: names.get(r.enteredById) ?? '—',
          lastSavedAt: r.updatedAt.toISOString(),
          waitingHours: waiting(r.createdAt, now),
          waitingDays: waitingDays(r.createdAt, now),
          version: r.version,
          can: can('DAILY_MIS', r.plant.id),
        },
      })),
      ...m.map((r) => ({
        at: r.createdAt,
        row: {
          id: r.id,
          module: 'MONTHLY_MIS' as const,
          plant: r.plant,
          period: isoDay(r.month).slice(0, 7),
          enteredBy: names.get(r.enteredById) ?? '—',
          lastSavedAt: r.updatedAt.toISOString(),
          waitingHours: waiting(r.createdAt, now),
          waitingDays: waitingDays(r.createdAt, now),
          version: r.version,
          can: can('MONTHLY_MIS', r.plant.id),
        },
      })),
    ];
    rows.sort((a, b) => b.at.getTime() - a.at.getTime() || b.row.id.localeCompare(a.row.id));
    return rows.slice(0, DASHBOARD_TABLE_ROWS).map((r) => r.row);
  }

  /** DASH-6: open Daily Exceptions, newest day first, Pending before Partial. */
  private async openExceptions(
    tx: Tx,
    scope: PlantScope,
    period: DashboardPeriod | null,
  ): Promise<DashboardExceptionRow[]> {
    const lineTotal = await tx.exceptionFormField.count({
      where: { kind: 'yes_no', form: { code: 'DAILY', active: true } },
    });
    const rows = await tx.dailyException.findMany({
      where: { ...this.exceptionWhere(scope, period), status: 'PENDING' },
      select: {
        id: true,
        reportDate: true,
        status: true,
        problemHighlight: true,
        plant: { select: { id: true, name: true, code: true } },
        _count: { select: { lines: { where: { answer: { not: null } } } } },
      },
      orderBy: [{ reportDate: 'desc' }, { status: 'asc' }, { createdAt: 'asc' }],
      take: DASHBOARD_TABLE_ROWS,
    });
    return rows.map((r) => ({
      id: r.id,
      plant: r.plant,
      reportDate: isoDay(r.reportDate),
      problemHighlight: r.problemHighlight,
      status: r.status === 'PARTIAL' ? 'PARTIAL' : 'PENDING',
      answered: r._count.lines,
      lineTotal,
    }));
  }

  /**
   * DASH-10 / D-124: bottling achieved (Approved Daily MIS 11 + 13, MT) against the projected
   * bottling of the plant master (year-wise volume for the FY ÷ days in that FY), per bucket.
   */
  async performance(
    access: ResolvedAccess,
    range: PerformanceRange,
    plantId?: string,
  ): Promise<PlantPerformance> {
    if (plantId !== undefined) assertPlant(access, plantId, DASHBOARD);
    const buckets = performanceBuckets(range, istToday());
    const first = buckets[0]?.from ?? istToday();
    const last = buckets[buckets.length - 1]?.to ?? istToday();
    const scope = this.moduleScope(access, 'DAILY_MIS', plantId);
    if (!scope) {
      return {
        range,
        points: buckets.map((b) => ({ ...b, achieved: null, target: '0.000', pending: false })),
        totals: { achieved: '0.000', target: '0.000' },
      };
    }
    const list = ids(scope);
    return this.asActor(access, async (tx) => {
      const achievedRows = await tx.$queryRaw<{ day: string; mt: string }[]>(Prisma.sql`
        SELECT m.report_date::text AS day,
               sum(COALESCE(m.normal_cylinder_despatch, 0) + COALESCE(m.ot_cylinder_despatch, 0))::text AS mt
          FROM daily_mis m JOIN plants p ON p.id = m.plant_id
         WHERE m.status = 'APPROVED' AND p.deleted_at IS NULL
           AND m.report_date BETWEEN ${first}::date AND ${last}::date
           AND (${list}::uuid[] IS NULL OR m.plant_id = ANY(${list}::uuid[]))
         GROUP BY m.report_date`);
      const achievedByDay = new Map(achievedRows.map((r) => [r.day, new Prisma.Decimal(r.mt)]));
      const pendingRows = await tx.$queryRaw<{ day: string }[]>(Prisma.sql`
        SELECT DISTINCT m.report_date::text AS day
          FROM daily_mis m JOIN plants p ON p.id = m.plant_id
         WHERE m.status <> 'APPROVED' AND p.deleted_at IS NULL
           AND m.report_date BETWEEN ${first}::date AND ${last}::date
           AND (${list}::uuid[] IS NULL OR m.plant_id = ANY(${list}::uuid[]))`);
      const pendingDays = new Set(pendingRows.map((r) => r.day));
      const plants = await tx.plant.findMany({
        where: { deletedAt: null, status: 'WORKING', ...(list ? { id: { in: list } } : {}) },
        select: {
          startDate: true,
          volumes: { where: { type: 'PROJECTED' }, select: { fy: true, volumeMt: true } },
        },
      });
      const perDay = new Map<string, Prisma.Decimal>();
      const fyDays = (fy: string): number => {
        const r = financialYearRange(fy);
        return daysBetween(r.start, r.end) + 1;
      };
      const targetOf = (day: string): Prisma.Decimal => {
        const fy = financialYearOf(day);
        let sum = new Prisma.Decimal(0);
        for (const p of plants) {
          if (isoDay(p.startDate) > day) continue;
          const v = p.volumes.find((x) => x.fy === fy);
          if (v) sum = sum.plus(v.volumeMt.div(fyDays(fy)));
        }
        return sum;
      };
      let totalA = new Prisma.Decimal(0);
      let totalT = new Prisma.Decimal(0);
      const points = buckets.map((b) => {
        let a = new Prisma.Decimal(0);
        let t = new Prisma.Decimal(0);
        let sawApproved = false;
        let pending = false;
        for (let d = b.from; d <= b.to; d = addDays(d, 1)) {
          const got = achievedByDay.get(d);
          if (got !== undefined) {
            a = a.plus(got);
            sawApproved = true;
          }
          if (pendingDays.has(d)) pending = true;
          const cached = perDay.get(d) ?? targetOf(d);
          perDay.set(d, cached);
          t = t.plus(cached);
        }
        // Totals add the shown (rounded) values, so the table sums to its total row.
        const achieved = sawApproved ? a.toFixed(3) : null;
        const target = t.toFixed(3);
        if (achieved !== null) totalA = totalA.plus(achieved);
        totalT = totalT.plus(target);
        return { ...b, achieved, target, pending };
      });
      return { range, points, totals: { achieved: totalA.toFixed(3), target: totalT.toFixed(3) } };
    });
  }
}
