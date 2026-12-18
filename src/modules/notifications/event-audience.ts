import type { Tx } from '../../prisma/prisma.service';
import {
  formatEventReceives,
  isConfigurableNoticeEvent,
  type NotificationEvent,
} from '../../shared';

export interface EventAudienceContext {
  plantId?: string | null;
  plantName?: string;
  remindUserIds?: readonly string[];
  /** True when any licence in the group has an empty remind list (legacy manager fallback). */
  remindListEmpty?: boolean;
  fallbackManagerId?: string | null;
}

export interface EventAudience {
  ids: string[];
  sentTo: string;
}

const PLANT_MANAGER = /^plant manager$/i;

/** Active working Admins (base role or any plant assignment). */
export async function adminUserIds(tx: Tx): Promise<string[]> {
  const rows = await tx.user.findMany({
    where: {
      loginStatus: 'ACTIVE',
      workingStatus: 'WORKING',
      OR: [{ baseRole: { isAdmin: true } }, { assignments: { some: { role: { isAdmin: true } } } }],
    },
    select: { id: true },
  });
  return rows.map((u) => u.id);
}

/** The Plant Manager(s) of a plant: its manager and anyone holding Plant Manager on it. */
export async function plantManagerIds(tx: Tx, plantId: string): Promise<string[]> {
  const plant = await tx.plant.findUnique({
    where: { id: plantId },
    select: { managerId: true },
  });
  const assigned = await tx.plantAssignment.findMany({
    where: { plantId, role: { name: 'Plant Manager' } },
    select: { userId: true },
  });
  return [...new Set([...(plant ? [plant.managerId] : []), ...assigned.map((a) => a.userId)])];
}

async function plantStaffIds(tx: Tx, plantId: string): Promise<string[]> {
  const [plant, assigned] = await Promise.all([
    tx.plant.findUnique({ where: { id: plantId }, select: { managerId: true } }),
    tx.plantAssignment.findMany({ where: { plantId }, select: { userId: true } }),
  ]);
  return [...new Set([...(plant ? [plant.managerId] : []), ...assigned.map((a) => a.userId)])];
}

async function holdersOfRole(
  tx: Tx,
  role: { id: string; name: string; isAdmin: boolean },
  plantId: string | null,
): Promise<string[]> {
  if (role.isAdmin) return adminUserIds(tx);
  if (PLANT_MANAGER.test(role.name.trim()) && plantId) return plantManagerIds(tx, plantId);
  const users = await tx.user.findMany({
    where: {
      loginStatus: 'ACTIVE',
      workingStatus: 'WORKING',
      OR: [
        { baseRoleId: role.id },
        plantId
          ? { assignments: { some: { roleId: role.id, plantId } } }
          : { assignments: { some: { roleId: role.id } } },
      ],
    },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

async function plantLabel(tx: Tx, ctx: EventAudienceContext): Promise<string | undefined> {
  if (ctx.plantName) return ctx.plantName;
  if (!ctx.plantId) return undefined;
  return (await tx.plant.findUnique({ where: { id: ctx.plantId }, select: { name: true } }))?.name;
}

function withPlant(label: string, plantName: string | undefined): string {
  return plantName ? `${label}, ${plantName}` : label;
}

async function legacyAudience(
  tx: Tx,
  event: NotificationEvent,
  ctx: EventAudienceContext,
  plantName: string | undefined,
): Promise<EventAudience> {
  if (event === 'LICENCE_DUE') {
    const listed = [...(ctx.remindUserIds ?? [])];
    const ids = [
      ...new Set([
        ...listed,
        ...(ctx.remindListEmpty && ctx.fallbackManagerId ? [ctx.fallbackManagerId] : []),
        ...(await adminUserIds(tx)),
      ]),
    ];
    return { ids, sentTo: withPlant('Plant Manager and Admin', plantName) };
  }
  if (
    (event === 'REPORT_SUBMITTED' || event === 'EXCEPTION_RAISED' || event === 'AUDIT_OVERDUE') &&
    ctx.plantId
  ) {
    return {
      ids: await plantManagerIds(tx, ctx.plantId),
      sentTo: withPlant('Plant Manager', plantName),
    };
  }
  return { ids: [], sentTo: plantName ?? '' };
}

/**
 * Who a system notice reaches. Until Admin saves a custom audience, MIS / Exception / Audit
 * still go to the Plant Manager of that plant, and License reminders still go to the licence
 * remind list (or the Plant Manager when that list is empty) plus Admin.
 */
export async function resolveEventAudience(
  tx: Tx,
  event: NotificationEvent,
  ctx: EventAudienceContext = {},
): Promise<EventAudience> {
  const plantName = await plantLabel(tx, ctx);
  const config = await tx.notificationEventConfig.findUnique({ where: { event } });
  if (!config?.customRecipients || !isConfigurableNoticeEvent(event)) {
    return legacyAudience(tx, event, ctx, plantName);
  }

  const ids = new Set<string>();
  if (event === 'LICENCE_DUE' && config.includeRemindList) {
    for (const id of ctx.remindUserIds ?? []) ids.add(id);
    if (ctx.remindListEmpty && ctx.fallbackManagerId) ids.add(ctx.fallbackManagerId);
  }
  if (config.recipientAllRoles && ctx.plantId) {
    for (const id of await plantStaffIds(tx, ctx.plantId)) ids.add(id);
  } else if (config.recipientRoleIds.length > 0) {
    const roles = await tx.role.findMany({
      where: { id: { in: config.recipientRoleIds } },
      select: { id: true, name: true, isAdmin: true },
    });
    for (const role of roles) {
      for (const id of await holdersOfRole(tx, role, ctx.plantId ?? null)) ids.add(id);
    }
  }
  for (const id of config.recipientUserIds) ids.add(id);

  const roleNames = config.recipientAllRoles
    ? []
    : (
        await tx.role.findMany({
          where: { id: { in: config.recipientRoleIds } },
          select: { name: true },
          orderBy: { name: 'asc' },
        })
      ).map((r) => r.name);
  const label =
    formatEventReceives({
      recipientAllRoles: config.recipientAllRoles,
      roleNames,
      userCount: config.recipientUserIds.length,
      includeRemindList: event === 'LICENCE_DUE' && config.includeRemindList,
    }) || 'Selected people';
  return { ids: [...ids], sentTo: withPlant(label, plantName) };
}
