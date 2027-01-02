import { createHash, randomUUID } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { namesOf, personRef } from '../../common/db/people-names';
import { AppError, ErrorCode } from '../../common/errors/app-error';
import type { RequestContext } from '../../common/security/request-context';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService, type Tx } from '../../prisma/prisma.service';
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_EVENT_LABEL,
  NOTIFICATION_EVENT_RECEIVERS,
  NOTIFICATION_MESSAGES,
  addDays,
  customNoticeSchema,
  formatEventReceives,
  isConfigurableNoticeEvent,
  logEventFromTitle,
  logEventMatches,
  logPlantMatches,
  logRoleMatches,
  logSearchMatches,
  type CustomNoticeInput,
  type CustomNoticePreview,
  type EventConfigInput,
  type EventConfigRow,
  type NotificationEvent,
  type SendLogPage,
  type SendLogQuery,
  type SendLogRow,
} from '../../shared';
import type { ResolvedAccess } from '../access/access.service';
import { AuditAction, AuditLogService } from '../audit-log/audit-log.service';
import type { IncomingFile, StoredFile } from '../attachments/attachments.service';
import { UPLOAD_MAX_BYTES, detectUploadType, safeFileName } from '../attachments/file-type';
import { SYSTEM_ACTOR } from './daily-notices';
import { NotificationsService, type NoticeOutcome } from './notifications.service';

const invalid = (path: string, message: string): AppError =>
  new AppError(HttpStatus.BAD_REQUEST, ErrorCode.VALIDATION_FAILED, message, [{ path, message }]);

/** IST midnight of a business date as an instant. */
const istStart = (day: string): Date => new Date(`${day}T00:00:00+05:30`);

const SCHEDULED_CUSTOM_PREFIX = 'custom_notice.schedule.';

interface ScheduledCustomNoticePayload {
  id: string;
  actorId: string;
  scheduledAt: string;
  input: CustomNoticeInput;
}

/**
 * Admin › Notification control (NOTIF-C1…C3, NOTIF-S1…S8): event switches, the Last sends log
 * and custom notices to a role, a plant and / or named people.
 */
@Injectable()
export class NotificationControlService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notices: NotificationsService,
    private readonly audit: AuditLogService,
  ) {}

  private system<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.prisma.runAs(SYSTEM_ACTOR, fn);
  }

  async events(): Promise<EventConfigRow[]> {
    return this.system(async (tx) => {
      const [rows, roles] = await Promise.all([
        tx.notificationEventConfig.findMany(),
        tx.role.findMany({ select: { id: true, name: true, isAdmin: true } }),
      ]);
      const names = await namesOf(
        tx,
        rows.map((r) => r.updatedById),
      );
      const roleName = new Map(roles.map((role) => [role.id, role.name]));
      return NOTIFICATION_EVENTS.map((event) => {
        const r = rows.find((x) => x.event === event);
        const otp = event === 'PASSWORD_OTP';
        const emailEnabled = r?.emailEnabled ?? otp;
        const configurable = isConfigurableNoticeEvent(event);
        const audience = configurable
          ? this.audienceOf(event, r, roles)
          : {
              recipientAllRoles: false,
              recipientRoleIds: [] as string[],
              recipientUserIds: [] as string[],
              includeRemindList: false,
            };
        const receives = configurable
          ? formatEventReceives({
              recipientAllRoles: audience.recipientAllRoles,
              roleNames: audience.recipientRoleIds
                .map((id) => roleName.get(id))
                .filter((name): name is string => Boolean(name)),
              userCount: audience.recipientUserIds.length,
              includeRemindList: audience.includeRemindList,
            }) || NOTIFICATION_EVENT_RECEIVERS[event]
          : NOTIFICATION_EVENT_RECEIVERS[event];
        return {
          event,
          label: NOTIFICATION_EVENT_LABEL[event],
          enabled: otp ? true : (r?.enabled ?? true),
          emailEnabled,
          receives,
          channel: otp
            ? 'SMS or email, as the person chose'
            : `In-app${emailEnabled ? ' + email' : ''}`,
          locked: otp,
          recipientConfigurable: configurable,
          ...audience,
          updatedBy: personRef(names, r?.updatedById ?? null),
          updatedAt: r?.updatedAt.toISOString() ?? null,
        };
      });
    });
  }

  async setEvent(
    access: ResolvedAccess,
    event: NotificationEvent,
    input: EventConfigInput,
    ctx: RequestContext,
  ): Promise<EventConfigRow[]> {
    if (event === 'PASSWORD_OTP' && (!input.enabled || !input.emailEnabled))
      throw invalid('enabled', NOTIFICATION_MESSAGES.eventLocked);
    await this.system(async (tx) => {
      const before = await tx.notificationEventConfig.findUnique({ where: { event } });
      const recipients = await this.recipientPatch(tx, event, input);
      const switches = { enabled: input.enabled, emailEnabled: input.emailEnabled };
      await tx.notificationEventConfig.upsert({
        where: { event },
        create: { event, ...switches, ...recipients, updatedById: access.userId },
        update: { ...switches, ...recipients, updatedById: access.userId },
      });
      await this.audit.record(
        {
          action: AuditAction.UPDATE,
          entity: 'notification_event',
          entityId: event,
          actorId: access.userId,
          ...(before
            ? {
                before: {
                  enabled: before.enabled,
                  emailEnabled: before.emailEnabled,
                  customRecipients: before.customRecipients,
                  recipientAllRoles: before.recipientAllRoles,
                  recipientRoleIds: before.recipientRoleIds,
                  recipientUserIds: before.recipientUserIds,
                  includeRemindList: before.includeRemindList,
                },
              }
            : {}),
          after: { ...switches, ...recipients },
          ctx,
        },
        tx,
      );
    });
    return this.events();
  }

  /** Saved audience, or the original default so the picker opens on today's recipients. */
  private audienceOf(
    event: NotificationEvent,
    row:
      | {
          customRecipients: boolean;
          recipientAllRoles: boolean;
          recipientRoleIds: string[];
          recipientUserIds: string[];
          includeRemindList: boolean;
        }
      | undefined,
    roles: readonly { id: string; name: string; isAdmin: boolean }[],
  ): {
    recipientAllRoles: boolean;
    recipientRoleIds: string[];
    recipientUserIds: string[];
    includeRemindList: boolean;
  } {
    if (row?.customRecipients) {
      return {
        recipientAllRoles: row.recipientAllRoles,
        recipientRoleIds: row.recipientRoleIds,
        recipientUserIds: row.recipientUserIds,
        includeRemindList: event === 'LICENCE_DUE' ? row.includeRemindList : false,
      };
    }
    if (event === 'LICENCE_DUE') {
      return {
        recipientAllRoles: false,
        recipientRoleIds: roles.filter((role) => role.isAdmin).map((role) => role.id),
        recipientUserIds: [],
        includeRemindList: true,
      };
    }
    return {
      recipientAllRoles: false,
      recipientRoleIds: roles
        .filter((role) => /^plant manager$/i.test(role.name.trim()))
        .map((role) => role.id),
      recipientUserIds: [],
      includeRemindList: false,
    };
  }

  private recipientFieldsPresent(input: EventConfigInput): boolean {
    return (
      input.recipientAllRoles !== undefined ||
      input.recipientRoleIds !== undefined ||
      input.recipientUserIds !== undefined ||
      input.includeRemindList !== undefined
    );
  }

  private async recipientPatch(
    tx: Tx,
    event: NotificationEvent,
    input: EventConfigInput,
  ): Promise<{
    customRecipients?: boolean;
    recipientAllRoles?: boolean;
    recipientRoleIds?: string[];
    recipientUserIds?: string[];
    includeRemindList?: boolean;
  }> {
    if (!this.recipientFieldsPresent(input) || !isConfigurableNoticeEvent(event)) return {};
    const recipientAllRoles = input.recipientAllRoles ?? false;
    const recipientRoleIds = [...new Set(input.recipientRoleIds ?? [])];
    const recipientUserIds = [...new Set(input.recipientUserIds ?? [])];
    const includeRemindList = input.includeRemindList ?? false;
    if (includeRemindList && event !== 'LICENCE_DUE')
      throw invalid('includeRemindList', NOTIFICATION_MESSAGES.eventRemindListOnly);
    if (
      !recipientAllRoles &&
      recipientRoleIds.length === 0 &&
      recipientUserIds.length === 0 &&
      !includeRemindList
    )
      throw invalid('recipientRoleIds', NOTIFICATION_MESSAGES.eventRecipientsRequired);
    if (recipientRoleIds.length > 0) {
      const found = await tx.role.count({ where: { id: { in: recipientRoleIds } } });
      if (found !== recipientRoleIds.length)
        throw invalid('recipientRoleIds', 'Choose a role that exists.');
    }
    if (recipientUserIds.length > 0) {
      const found = await tx.user.count({
        where: { id: { in: recipientUserIds }, workingStatus: 'WORKING' },
      });
      if (found !== recipientUserIds.length)
        throw invalid('recipientUserIds', NOTIFICATION_MESSAGES.personRequired);
    }
    return {
      customRecipients: true,
      recipientAllRoles,
      recipientRoleIds: recipientAllRoles ? [] : recipientRoleIds,
      recipientUserIds,
      includeRemindList: event === 'LICENCE_DUE' ? includeRemindList : false,
    };
  }

  async sendLog(q: SendLogQuery): Promise<SendLogPage> {
    return this.system(async (tx) => {
      const empty = {
        rows: [],
        total: 0,
        page: q.page,
        pageSize: q.pageSize,
      };
      if (q.failedOnly === 'true' && q.state && q.state !== 'FAILED' && q.state !== 'SKIPPED') {
        return empty;
      }

      const plantName = q.plantId
        ? ((await tx.plant.findUnique({ where: { id: q.plantId }, select: { name: true } }))
            ?.name ?? null)
        : null;
      if (q.plantId && !plantName) return empty;

      const stateWhere: Prisma.NotificationSendLogWhereInput = q.state
        ? { state: q.state }
        : q.failedOnly === 'true'
          ? { state: { in: ['FAILED', 'SKIPPED'] } }
          : {};

      const where: Prisma.NotificationSendLogWhereInput = {
        ...(q.category ? { category: q.category } : {}),
        ...stateWhere,
        ...(q.channel ? { channel: q.channel } : {}),
        ...(q.from || q.to
          ? {
              at: {
                ...(q.from ? { gte: istStart(q.from) } : {}),
                ...(q.to ? { lt: istStart(addDays(q.to, 1)) } : {}),
              },
            }
          : {}),
      };

      const include = {
        notification: { select: { event: true, plantId: true } },
      } as const;

      const mapRow = (
        r: Prisma.NotificationSendLogGetPayload<{ include: typeof include }>,
      ): SendLogRow => ({
        id: r.id,
        at: r.at.toISOString(),
        category: r.category,
        title: r.title,
        sentTo: r.sentTo,
        recipientCount: r.recipientCount,
        channel: r.channel,
        state: r.state,
        error: r.error,
        event: r.notification?.event ?? logEventFromTitle(r.title),
      });

      const hasDerivedFilters = Boolean(q.event || q.role || q.plantId || q.q);
      if (!hasDerivedFilters) {
        const [rows, total] = await Promise.all([
          tx.notificationSendLog.findMany({
            where,
            include,
            orderBy: [{ at: 'desc' }, { id: 'desc' }],
            skip: (q.page - 1) * q.pageSize,
            take: q.pageSize,
          }),
          tx.notificationSendLog.count({ where }),
        ]);
        return {
          rows: rows.map(mapRow),
          total,
          page: q.page,
          pageSize: q.pageSize,
        };
      }

      const candidates = await tx.notificationSendLog.findMany({
        where,
        include,
        orderBy: [{ at: 'desc' }, { id: 'desc' }],
      });

      const filtered = candidates.filter((r) => {
        const mapped = mapRow(r);
        if (q.q && !logSearchMatches(mapped, q.q)) return false;
        if (q.event && !logEventMatches(mapped, q.event)) return false;
        if (q.role && !logRoleMatches(r.sentTo, q.role)) return false;
        if (q.plantId) {
          const matchesPlant =
            r.notification?.plantId === q.plantId ||
            (plantName !== null && logPlantMatches(r, plantName));
          if (!matchesPlant) return false;
        }
        return true;
      });

      const start = (q.page - 1) * q.pageSize;
      return {
        rows: filtered.slice(start, start + q.pageSize).map(mapRow),
        total: filtered.length,
        page: q.page,
        pageSize: q.pageSize,
      };
    });
  }

  /** Who a custom notice reaches (NOTIF-S2…S4): active, working people only. */
  private async recipients(
    tx: Tx,
    input: CustomNoticeInput,
  ): Promise<{ ids: string[]; names: string[]; label: string }> {
    const role = input.roleId ?? null;
    const plant = input.plantId ?? null;
    const specificRole = role && role !== 'ALL' ? role : null;
    const specificPlant = plant && plant !== 'ALL' ? plant : null;
    const groups: Prisma.UserWhereInput[] = [];
    if (role || plant) {
      if (specificRole && specificPlant)
        groups.push({ assignments: { some: { roleId: specificRole, plantId: specificPlant } } });
      else if (specificRole)
        groups.push({
          OR: [{ baseRoleId: specificRole }, { assignments: { some: { roleId: specificRole } } }],
        });
      else if (specificPlant) groups.push({ assignments: { some: { plantId: specificPlant } } });
      else groups.push({});
    }
    if (input.userIds.length > 0) groups.push({ id: { in: input.userIds } });
    const users = await tx.user.findMany({
      where: { loginStatus: 'ACTIVE', workingStatus: 'WORKING', OR: groups },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    const roleName = specificRole
      ? (await tx.role.findUnique({ where: { id: specificRole }, select: { name: true } }))?.name
      : null;
    const plantName = specificPlant
      ? (await tx.plant.findUnique({ where: { id: specificPlant }, select: { name: true } }))?.name
      : null;
    const parts = [
      role ? (roleName ?? 'All roles') : null,
      plant ? (plantName ?? 'All plants') : null,
      input.userIds.length ? `${String(input.userIds.length)} named people` : null,
    ].filter(Boolean);
    return {
      ids: users.map((u) => u.id),
      names: users.map((u) => u.name),
      label: parts.join(' · '),
    };
  }

  async preview(input: CustomNoticeInput): Promise<CustomNoticePreview> {
    return this.system(async (tx) => {
      const r = await this.recipients(tx, input);
      return { recipientCount: r.ids.length, sample: r.names.slice(0, 5) };
    });
  }

  private async dispatchCustomNow(
    tx: Tx,
    actorId: string,
    input: CustomNoticeInput,
    ctx?: RequestContext,
  ): Promise<NoticeOutcome> {
    const r = await this.recipients(tx, input);
    if (r.ids.length === 0) throw invalid('roleId', NOTIFICATION_MESSAGES.noRecipients);
    if (input.attachmentId) await this.requireOpenFile(tx, actorId, input.attachmentId);
    const outcome = await this.notices.notify(tx, {
      category: 'CUSTOM',
      event: null,
      customCategory: input.customCategory,
      title: input.title,
      body: input.message,
      senderId: actorId,
      plantId: input.plantId && input.plantId !== 'ALL' ? input.plantId : null,
      recipients: r.ids,
      canAcknowledge: input.canAcknowledge,
      canReply: input.canReply,
      ...(input.channels ? { channels: input.channels } : {}),
      sentTo: r.label,
    });
    if (input.attachmentId && outcome.state === 'SENT') {
      await tx.notificationFile.update({
        where: { id: input.attachmentId },
        data: { notificationId: outcome.id },
      });
    }
    await this.audit.record(
      {
        action: AuditAction.CREATE,
        entity: 'notification',
        entityId: outcome.state === 'SENT' ? outcome.id : 'skipped',
        actorId,
        after: { title: input.title, recipients: r.ids.length, sentTo: r.label },
        ...(ctx ? { ctx } : {}),
      },
      tx,
    );
    return outcome;
  }

  async sendCustom(
    access: ResolvedAccess,
    input: CustomNoticeInput,
    ctx: RequestContext,
  ): Promise<NoticeOutcome> {
    return this.system(async (tx) => {
      if (input.scheduledAt) {
        const scheduledMs = Date.parse(input.scheduledAt);
        if (Number.isNaN(scheduledMs) || scheduledMs <= Date.now()) {
          throw invalid('scheduledAt', 'Scheduled date and time must be in the future (IST).');
        }
        const r = await this.recipients(tx, input);
        if (r.ids.length === 0) throw invalid('roleId', NOTIFICATION_MESSAGES.noRecipients);
        if (input.attachmentId) await this.requireOpenFile(tx, access.userId, input.attachmentId);
        const scheduleId = randomUUID();
        const scheduledIso = new Date(scheduledMs).toISOString();
        const storedPayload: ScheduledCustomNoticePayload = {
          id: scheduleId,
          actorId: access.userId,
          scheduledAt: scheduledIso,
          input: { ...input, scheduledAt: null },
        };
        await tx.appSetting.create({
          data: {
            key: `${SCHEDULED_CUSTOM_PREFIX}${scheduleId}`,
            value: storedPayload as unknown as Prisma.InputJsonValue,
            updatedById: access.userId,
          },
        });
        await this.audit.record(
          {
            action: AuditAction.CREATE,
            entity: 'scheduled_notification',
            entityId: scheduleId,
            actorId: access.userId,
            after: {
              title: input.title,
              recipients: r.ids.length,
              sentTo: r.label,
              scheduledAt: scheduledIso,
            },
            ctx,
          },
          tx,
        );
        return {
          state: 'SCHEDULED',
          id: scheduleId,
          recipients: r.ids.length,
          scheduledAt: scheduledIso,
        };
      }

      return this.dispatchCustomNow(tx, access.userId, input, ctx);
    });
  }

  /** Dispatch any scheduled custom notices whose scheduled instant has passed. */
  async dispatchDueScheduled(now: Date = new Date()): Promise<number> {
    const rows = await this.system((tx) =>
      tx.appSetting.findMany({
        where: { key: { startsWith: SCHEDULED_CUSTOM_PREFIX } },
      }),
    );
    if (rows.length === 0) return 0;

    let dispatched = 0;
    const nowMs = now.getTime();
    for (const row of rows) {
      const payload = row.value as unknown as Partial<ScheduledCustomNoticePayload> | null;
      const dueMs = payload?.scheduledAt ? Date.parse(payload.scheduledAt) : Number.NaN;
      if (Number.isNaN(dueMs) || dueMs > nowMs) continue;

      await this.system(async (tx) => {
        const claimed = await tx.appSetting.deleteMany({ where: { key: row.key } });
        if (claimed.count === 0) return;
        const parsed = customNoticeSchema.safeParse(payload?.input);
        if (!parsed.success || !payload?.actorId) return;
        try {
          await this.dispatchCustomNow(tx, payload.actorId, parsed.data);
          dispatched += 1;
        } catch (e: unknown) {
          if (e instanceof AppError && e.code === ErrorCode.VALIDATION_FAILED) {
            return;
          }
          throw e;
        }
      });
    }
    return dispatched;
  }

  async uploadFile(
    access: ResolvedAccess,
    file: IncomingFile,
  ): Promise<{ id: string; fileName: string; sizeBytes: number; mimeType: string }> {
    const buffer = file.buffer;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0 || buffer.length > UPLOAD_MAX_BYTES) {
      throw invalid('file', 'Only PDF, JPG, PNG or XLSX files up to 10 MB are allowed.');
    }
    const mime = detectUploadType(buffer);
    if (!mime) throw invalid('file', 'Only PDF, JPG, PNG or XLSX files up to 10 MB are allowed.');
    const id = randomUUID();
    const fileName = safeFileName(file.originalname, mime);
    const sha256 = createHash('sha256').update(buffer).digest('hex');
    await this.system((tx) =>
      tx.notificationFile.create({
        data: {
          id,
          content: Uint8Array.from(buffer),
          fileName,
          mimeType: mime,
          sizeBytes: buffer.length,
          sha256,
          uploadedById: access.userId,
        },
      }),
    );
    return { id, fileName, sizeBytes: buffer.length, mimeType: mime };
  }

  async previewFile(access: ResolvedAccess, id: string): Promise<StoredFile> {
    return this.system(async (tx) => {
      const row = await tx.notificationFile.findUnique({ where: { id } });
      if (!row) throw invalid('file', 'File not found.');
      if (!access.isAdmin && row.uploadedById !== access.userId) {
        throw new AppError(HttpStatus.FORBIDDEN, ErrorCode.FORBIDDEN, 'You cannot open this file.');
      }
      return { body: Buffer.from(row.content), fileName: row.fileName, contentType: row.mimeType };
    });
  }

  private async requireOpenFile(tx: Tx, actorId: string, id: string): Promise<void> {
    const row = await tx.notificationFile.findUnique({ where: { id } });
    if (!row || row.notificationId) throw invalid('attachmentId', 'Attach the file again.');
    if (row.uploadedById !== actorId) throw invalid('attachmentId', 'Attach the file again.');
  }
}
