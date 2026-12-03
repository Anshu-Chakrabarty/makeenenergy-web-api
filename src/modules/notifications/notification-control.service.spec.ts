import { NotificationControlService } from './notification-control.service';
import type { PrismaService } from '../../prisma/prisma.service';
import type { AuditLogService } from '../audit-log/audit-log.service';
import type { NotificationsService } from './notifications.service';

describe('NotificationControlService.sendLog', () => {
  const rows = [
    {
      id: 'log-1',
      notificationId: 'n-1',
      at: new Date('2026-12-01T10:00:00+05:30'),
      category: 'SYSTEM' as const,
      title: 'Daily MIS submitted — HPCL Yediyur 01-12-2026',
      sentTo: 'Plant Manager, HPCL Yediyur',
      recipientCount: 2,
      channel: 'IN_APP' as const,
      state: 'SENT' as const,
      error: null,
      notification: { event: 'REPORT_SUBMITTED' as const, plantId: 'p-yediyur' },
    },
    {
      id: 'log-2',
      notificationId: 'n-2',
      at: new Date('2026-12-01T09:00:00+05:30'),
      category: 'CUSTOM' as const,
      title: 'Safety drill',
      sentTo: 'All roles · All plants',
      recipientCount: 15,
      channel: 'EMAIL' as const,
      state: 'FAILED' as const,
      error: 'SMTP timeout',
      notification: { event: null, plantId: null },
    },
    {
      id: 'log-3',
      notificationId: null,
      at: new Date('2026-11-30T08:00:00+05:30'),
      category: 'SYSTEM' as const,
      title: 'Audit observation overdue — HPCL Chennai',
      sentTo: 'Plant Manager, HPCL Chennai',
      recipientCount: 0,
      channel: 'IN_APP' as const,
      state: 'SKIPPED' as const,
      error: 'Event switched off',
      notification: null,
    },
  ];

  function createService() {
    const findMany = jest.fn().mockResolvedValue(rows);
    const count = jest.fn().mockResolvedValue(rows.length);
    const findPlant = jest.fn().mockResolvedValue({ name: 'HPCL Yediyur' });
    const tx = {
      notificationSendLog: { findMany, count },
      plant: { findUnique: findPlant },
    };
    const prisma = {
      runAs: (_actor: unknown, fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    const service = new NotificationControlService(
      prisma,
      {} as NotificationsService,
      {} as AuditLogService,
    );
    return { service, findMany, count, findPlant };
  }

  it('returns log rows with resolved event codes and supports fast DB pagination', async () => {
    const { service, findMany, count } = createService();
    const res = await service.sendLog({ page: 1, pageSize: 200 });

    expect(res.total).toBe(3);
    expect(res.rows.map((r) => ({ id: r.id, event: r.event }))).toEqual([
      { id: 'log-1', event: 'REPORT_SUBMITTED' },
      { id: 'log-2', event: null },
      { id: 'log-3', event: 'AUDIT_OVERDUE' },
    ]);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 200 }));
    expect(count).toHaveBeenCalledTimes(1);
  });

  it('filters by event, role, and plantId consistently', async () => {
    const { service } = createService();

    const byEvent = await service.sendLog({ page: 1, pageSize: 50, event: 'DAILY_MIS_SUBMITTED' });
    expect(byEvent.rows.map((r) => r.id)).toEqual(['log-1']);
    expect(byEvent.total).toBe(1);

    const byRole = await service.sendLog({ page: 1, pageSize: 50, role: 'Plant Manager' });
    expect(byRole.rows.map((r) => r.id)).toEqual(['log-1', 'log-3']);

    const byPlant = await service.sendLog({
      page: 1,
      pageSize: 50,
      plantId: '0190a000-0000-7000-8000-000000000001',
    });
    expect(byPlant.rows.map((r) => r.id)).toEqual(['log-1']);
  });

  it('supports universal search across timing, subject, notice type, recipients, and channels', async () => {
    const { service } = createService();

    // Matches Recipients
    const byRecipient = await service.sendLog({ page: 1, pageSize: 50, q: 'Chennai' });
    expect(byRecipient.rows.map((r) => r.id)).toEqual(['log-3']);

    const byRoleRecipient = await service.sendLog({ page: 1, pageSize: 50, q: 'All roles' });
    expect(byRoleRecipient.rows.map((r) => r.id)).toEqual(['log-2']);

    // Matches Notice Type
    const byNoticeType = await service.sendLog({ page: 1, pageSize: 50, q: 'Custom notice' });
    expect(byNoticeType.rows.map((r) => r.id)).toEqual(['log-2']);

    // Matches Channels / Error
    const byError = await service.sendLog({ page: 1, pageSize: 50, q: 'SMTP timeout' });
    expect(byError.rows.map((r) => r.id)).toEqual(['log-2']);

    // Matches Timing (IST)
    const byTiming = await service.sendLog({ page: 1, pageSize: 50, q: '30 Nov' });
    expect(byTiming.rows.map((r) => r.id)).toEqual(['log-3']);
  });

  it('short-circuits contradictory state + failedOnly queries', async () => {
    const { service, findMany } = createService();
    const res = await service.sendLog({
      page: 1,
      pageSize: 50,
      state: 'SENT',
      failedOnly: 'true',
    });
    expect(res).toEqual({ rows: [], total: 0, page: 1, pageSize: 50 });
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('NotificationControlService.sendCustom & scheduled dispatch', () => {
  const actor = { userId: '0190a000-0000-7000-8000-000000000099' } as never;
  const ctx = { ip: '127.0.0.1', userAgent: 'jest', requestId: 'req-1' };
  const baseInput = {
    customCategory: 'General' as const,
    roleId: 'ALL' as const,
    plantId: null,
    userIds: [],
    title: 'Scheduled maintenance',
    message: 'Shutdown window starts soon.',
    canAcknowledge: false,
    canReply: false,
    channels: { inApp: true, email: true, whatsapp: false },
  };

  it('sends immediately when scheduledAt is absent and passes channels to notify', async () => {
    const notify = jest.fn().mockResolvedValue({ state: 'SENT', id: 'n-10', recipients: 2 });
    const record = jest.fn().mockResolvedValue(undefined);
    const tx = {
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'u-1', name: 'Asha Nair' },
          { id: 'u-2', name: 'Ravi Kumar' },
        ]),
      },
      appSetting: { create: jest.fn() },
    };
    const prisma = {
      runAs: (_actor: unknown, fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    const service = new NotificationControlService(
      prisma,
      { notify } as unknown as NotificationsService,
      { record } as unknown as AuditLogService,
    );

    const out = await service.sendCustom(actor, baseInput, ctx);
    expect(out).toEqual({ state: 'SENT', id: 'n-10', recipients: 2 });
    expect(notify).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        category: 'CUSTOM',
        title: 'Scheduled maintenance',
        channels: { inApp: true, email: true, whatsapp: false },
        recipients: ['u-1', 'u-2'],
      }),
    );
    expect(tx.appSetting.create).not.toHaveBeenCalled();
  });

  it('persists future scheduled notices and dispatches them once due', async () => {
    const store = new Map<string, { key: string; value: unknown }>();
    const notify = jest.fn().mockResolvedValue({ state: 'SENT', id: 'n-11', recipients: 1 });
    const record = jest.fn().mockResolvedValue(undefined);
    const tx = {
      user: {
        findMany: jest.fn().mockResolvedValue([{ id: 'u-1', name: 'Asha Nair' }]),
      },
      appSetting: {
        create: jest.fn(({ data }: { data: { key: string; value: unknown } }) => {
          store.set(data.key, { key: data.key, value: data.value });
          return Promise.resolve(data);
        }),
        findMany: jest.fn(() => Promise.resolve([...store.values()])),
        deleteMany: jest.fn(({ where }: { where: { key: string } }) => {
          const existed = store.delete(where.key);
          return Promise.resolve({ count: existed ? 1 : 0 });
        }),
      },
    };
    const prisma = {
      runAs: (_actor: unknown, fn: (t: typeof tx) => unknown) => fn(tx),
    } as unknown as PrismaService;
    const service = new NotificationControlService(
      prisma,
      { notify } as unknown as NotificationsService,
      { record } as unknown as AuditLogService,
    );

    const futureIso = '2030-08-15T09:30:00+05:30';
    const scheduled = await service.sendCustom(
      actor,
      { ...baseInput, scheduledAt: futureIso },
      ctx,
    );
    expect(scheduled).toMatchObject({
      state: 'SCHEDULED',
      recipients: 1,
      scheduledAt: new Date(futureIso).toISOString(),
    });
    expect(notify).not.toHaveBeenCalled();
    expect(store.size).toBe(1);

    // Before due time: dispatches nothing
    expect(await service.dispatchDueScheduled(new Date('2030-08-15T09:29:00+05:30'))).toBe(0);
    expect(store.size).toBe(1);

    // At or after due time: dispatches once and removes from store
    expect(await service.dispatchDueScheduled(new Date('2030-08-15T09:30:05+05:30'))).toBe(1);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(0);
  });
});
