// MAKEEN domain contract — identical copy in api/src/shared and web/src/shared.
// Edit both copies together; CI (contract.yml) fails if they differ. See DECISIONS D-49.

import { z } from 'zod';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_EVENTS,
  SEND_CHANNELS,
  SEND_STATES,
  type NotificationEvent,
} from '../enums';
import { addDays, isIsoDate, istToday, type IsoDate } from '../ist';
import { FIELD_MESSAGES } from './field-values';

export const NOTIFICATION_MESSAGES = {
  replyRequired: 'Write a reply before sending.',
  messageRequired: 'Enter message',
  titleRequired: 'Enter title',
  personRequired: 'Choose the person to write to.',
  targetRequired: 'Choose a role, a plant or named people.',
  categoryRequired: 'Choose a category.',
  noRecipients: 'Nobody matches this role / plant / people choice.',
  notFound: 'Notice not found.',
  cannotAcknowledge: 'This notice has no Acknowledge button.',
  cannotReply: 'This notice cannot be replied to.',
  selfNote: 'You cannot send a note to yourself.',
  eventLocked: 'The password OTP is always sent — it cannot be switched off.',
  toBeforeFrom: 'The To date cannot be before the From date.',
} as const;

/** The eight events of the spec (“The user cycle — events”), in order. */
export const NOTIFICATION_EVENT_LABEL: Readonly<Record<NotificationEvent, string>> = {
  REPORT_SUBMITTED: '1. Daily MIS or Daily Exception submitted',
  EXCEPTION_RAISED: '2. Daily Exception has a Yes line or an incident',
  REPORT_DECIDED: '3. A day or month Approved or Returned',
  LICENCE_DUE: '4. Licence Due or Expired',
  AUDIT_OVERDUE: '5. Audit observation past its target date',
  ACCESS_CHANGED: '6. Plant or access assigned or turned off',
  PASSWORD_OTP: '7. Password OTP',
  PERSON_NOTE: '8. A written note from one person to another',
};

/** “Who receives” column of Notification control (NOTIF-C1). */
export const NOTIFICATION_EVENT_RECEIVERS: Readonly<Record<NotificationEvent, string>> = {
  REPORT_SUBMITTED: 'Plant Manager of the plant',
  EXCEPTION_RAISED: 'Plant Manager of the plant',
  REPORT_DECIDED: 'The person who entered it',
  LICENCE_DUE: 'Remind list on the licence',
  AUDIT_OVERDUE: 'Plant Manager of the plant',
  ACCESS_CHANGED: 'That person and the Plant Manager',
  PASSWORD_OTP: 'The person (KEKA mobile or email, as chosen)',
  PERSON_NOTE: 'The named person',
};

/** Custom notice categories (NOTIF-S1). */
export const CUSTOM_CATEGORIES = [
  'Safety',
  'Operations',
  'Maintenance',
  'Quality',
  'HR',
  'General',
] as const;
export type CustomCategory = (typeof CUSTOM_CATEGORIES)[number];

/** Read state filter of the general inbox (D-137: Acknowledge / Replies left out for now). */
export const INBOX_FILTERS = ['ALL', 'UNREAD', 'READ'] as const;
export type InboxFilter = (typeof INBOX_FILTERS)[number];

/**
 * What a notice is about (D-137), taken from the row it links to. Notices with no report row —
 * access changes, person notes, custom notices — are `OTHER`.
 */
export const NOTICE_TOPICS = ['MIS', 'EXCEPTION', 'LICENCE', 'AUDIT', 'OTHER'] as const;
export type NoticeTopic = (typeof NOTICE_TOPICS)[number];

export const NOTICE_TOPIC_LABEL: Readonly<Record<NoticeTopic, string>> = {
  MIS: 'MIS',
  EXCEPTION: 'Exceptions',
  LICENCE: 'Licence',
  AUDIT: 'Audit',
  OTHER: 'Other',
};

/** Link entities behind each topic; anything not listed here is `OTHER`. */
export const NOTICE_TOPIC_ENTITIES: Readonly<
  Record<Exclude<NoticeTopic, 'OTHER'>, readonly string[]>
> = {
  MIS: ['daily_mis', 'monthly_mis'],
  EXCEPTION: ['daily_exception'],
  LICENCE: ['licence'],
  AUDIT: ['audit'],
};

export function noticeTopic(entity: string | null): NoticeTopic {
  if (entity)
    for (const [topic, entities] of Object.entries(NOTICE_TOPIC_ENTITIES))
      if (entities.includes(entity)) return topic as NoticeTopic;
  return 'OTHER';
}

/** The inbox opens on the last 30 days (D-137). */
export const INBOX_DEFAULT_DAYS = 30;

/** The last `days` IST calendar days, today included. */
export function lastDaysRange(
  days: number,
  today: IsoDate = istToday(),
): { from: IsoDate; to: IsoDate } {
  return { from: addDays(today, -(days - 1)), to: today };
}

const isoDate = z
  .string()
  .refine((v) => isIsoDate(v), FIELD_MESSAGES.dateInvalid)
  .optional();

export const inboxQuerySchema = z
  .object({
    filter: z.enum(INBOX_FILTERS).default('ALL'),
    topic: z.enum(NOTICE_TOPICS).optional(),
    /** IST calendar dates, both included. */
    from: isoDate,
    to: isoDate,
    q: z.string().trim().max(100).optional(),
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(30),
  })
  .superRefine((v, ctx) => {
    if (v.from && v.to && v.to < v.from)
      ctx.addIssue({ code: 'custom', path: ['to'], message: NOTIFICATION_MESSAGES.toBeforeFrom });
  });
export type InboxQuery = z.infer<typeof inboxQuerySchema>;

const text = (max: number, message: string) =>
  z.string({ error: message }).trim().min(1, message).max(max, FIELD_MESSAGES.tooLong(max));

export const replySchema = z.object({ text: text(2000, NOTIFICATION_MESSAGES.replyRequired) });

/** A written note to a named person (event 8). */
export const personNoteSchema = z.object({
  toUserId: z.uuid({ error: NOTIFICATION_MESSAGES.personRequired }),
  message: text(2000, NOTIFICATION_MESSAGES.messageRequired),
});
export type PersonNoteInput = z.infer<typeof personNoteSchema>;

export const peopleSearchSchema = z.object({ q: z.string().trim().max(60).default('') });

export const eventConfigSchema = z.object({ enabled: z.boolean(), emailEnabled: z.boolean() });

/** `ALL` = “All roles” / “All plants”; absent = not chosen. */
const target = z
  .union([z.literal('ALL'), z.uuid()])
  .nullable()
  .optional();

/** Send custom notification (NOTIF-S1…S8). Read is always possible; Acknowledge / Reply optional. */
export const customNoticeSchema = z
  .object({
    customCategory: z.enum(CUSTOM_CATEGORIES, { error: NOTIFICATION_MESSAGES.categoryRequired }),
    roleId: target,
    plantId: target,
    userIds: z.array(z.uuid()).max(500).default([]),
    title: text(200, NOTIFICATION_MESSAGES.titleRequired),
    message: text(5000, NOTIFICATION_MESSAGES.messageRequired),
    canAcknowledge: z.boolean().default(false),
    canReply: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.roleId && !v.plantId && v.userIds.length === 0)
      ctx.addIssue({
        code: 'custom',
        path: ['roleId'],
        message: NOTIFICATION_MESSAGES.targetRequired,
      });
  });
export type CustomNoticeInput = z.infer<typeof customNoticeSchema>;

/**
 * How a log row is recognised as one of the eight events. The live log stores the subject, not the
 * event, so the subject prefix is the record. Keep this list aligned with the titles the engine writes.
 */
export const LOG_EVENT_PREFIXES: readonly {
  event: NotificationEvent;
  prefixes: readonly string[];
}[] = [
  {
    event: 'REPORT_SUBMITTED',
    prefixes: ['Daily MIS submitted', 'Monthly MIS submitted', 'Daily Exception submitted'],
  },
  { event: 'EXCEPTION_RAISED', prefixes: ['Exception —'] },
  {
    event: 'REPORT_DECIDED',
    prefixes: [
      'Daily MIS Approved',
      'Daily MIS Returned',
      'Monthly MIS Approved',
      'Monthly MIS Returned',
    ],
  },
  {
    event: 'LICENCE_DUE',
    prefixes: ['Licence Due', 'Licence Expired', 'Skipped licence reminders'],
  },
  { event: 'AUDIT_OVERDUE', prefixes: ['Audit observation overdue'] },
  { event: 'ACCESS_CHANGED', prefixes: ['Your access changed', 'Access changed'] },
  { event: 'PASSWORD_OTP', prefixes: ['Password OTP'] },
  { event: 'PERSON_NOTE', prefixes: ['Note from', 'Reply from'] },
];

/** Event named by a log subject, or null when the subject is not one of the eight events. */
export function logEventFromTitle(title: string): NotificationEvent | null {
  for (const row of LOG_EVENT_PREFIXES) {
    if (row.prefixes.some((prefix) => title.startsWith(prefix))) return row.event;
  }
  return null;
}

/** True when this log row is the selected event, including a custom notice. */
export function logEventMatches(
  row: { title: string; category: string; event?: NotificationEvent | null },
  event: LogEventFilter,
): boolean {
  if (event === 'CUSTOM') return row.category === 'CUSTOM';
  return row.event === event || logEventFromTitle(row.title) === event;
}

/** True when the log's "sent to" text is addressed to this role. */
export function logRoleMatches(sentTo: string, role: string): boolean {
  const hay = sentTo.toLowerCase();
  const needle = role.toLowerCase();
  return hay.startsWith(needle) || hay.includes(`and ${needle}`);
}

/** True when the subject or the audience names this plant. */
export function logPlantMatches(
  row: { title: string; sentTo: string },
  plantName: string,
): boolean {
  return (
    row.title.endsWith(`, ${plantName}`) ||
    row.sentTo.endsWith(`, ${plantName}`) ||
    row.title.includes(`(${plantName})`)
  );
}

export const LOG_EVENT_FILTERS = [...NOTIFICATION_EVENTS, 'CUSTOM'] as const;
export type LogEventFilter = (typeof LOG_EVENT_FILTERS)[number];

/** Last sends log filters (NOTIF-C3): category, dates, and the log screen's own filters. */
export const sendLogQuerySchema = z.object({
  category: z.enum(NOTIFICATION_CATEGORIES).optional(),
  from: isoDate,
  to: isoDate,
  state: z.enum(SEND_STATES).optional(),
  channel: z.enum(SEND_CHANNELS).optional(),
  event: z.enum(LOG_EVENT_FILTERS).optional(),
  role: z.string().trim().min(1).max(80).optional(),
  plantId: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
  failedOnly: z.enum(['true', 'false']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(2_000).default(50),
});
export type SendLogQuery = z.infer<typeof sendLogQuerySchema>;

/** Where a notice opens (NOTIF-2): the exact row it refers to. */
export function noticeHref(entity: string | null, id: string | null): string | null {
  if (!entity || !id) return null;
  switch (entity) {
    case 'daily_mis':
      return `/daily-mis/${id}`;
    case 'monthly_mis':
      return `/monthly-mis/${id}`;
    case 'daily_exception':
      return `/daily-exceptions/${id}`;
    case 'licence':
      return `/licences/${id}`;
    case 'audit':
      return `/audit/${id}`;
    case 'plant':
      return `/plant-master/${id}`;
    case 'notification':
      return `/notifications/${id}`;
    default:
      return null;
  }
}
