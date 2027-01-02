// MAKEEN domain contract — identical copy in api/src/shared and web/src/shared.
// Edit both copies together; CI (contract.yml) fails if they differ. See DECISIONS D-49.

import { formatInTimeZone } from 'date-fns-tz';
import { z } from 'zod';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_EVENTS,
  SEND_CHANNELS,
  SEND_STATES,
  type NotificationEvent,
  type SendChannel,
  type SendState,
} from '../enums';
import { formatNumber } from '../format';
import {
  IST_TIME_ZONE,
  addDays,
  formatDateTimeIst,
  isIsoDate,
  istToday,
  type IsoDate,
} from '../ist';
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
  eventRecipientsRequired: 'Choose who will get this notification.',
  eventRemindListOnly: 'The remind list applies only to License reminders.',
} as const;

/** System notices whose audience Admin can choose on Notification control. */
export const CONFIGURABLE_NOTICE_EVENTS = [
  'REPORT_SUBMITTED',
  'EXCEPTION_RAISED',
  'LICENCE_DUE',
  'AUDIT_OVERDUE',
] as const;
export type ConfigurableNoticeEvent = (typeof CONFIGURABLE_NOTICE_EVENTS)[number];

export function isConfigurableNoticeEvent(
  event: NotificationEvent,
): event is ConfigurableNoticeEvent {
  return (CONFIGURABLE_NOTICE_EVENTS as readonly string[]).includes(event);
}

/** Short names for the stored events. The log filter uses the separate choices below. */
export const NOTIFICATION_EVENT_LABEL: Readonly<Record<NotificationEvent, string>> = {
  REPORT_SUBMITTED: 'Report submitted',
  EXCEPTION_RAISED: 'Daily Exception flagged',
  REPORT_DECIDED: 'Report decision',
  LICENCE_DUE: 'License reminder',
  AUDIT_OVERDUE: 'Audit observation overdue',
  ACCESS_CHANGED: 'Access changed',
  PASSWORD_OTP: 'Password code',
  PERSON_NOTE: 'Written note',
};

/** “Who receives” column of Notification control (NOTIF-C1). */
export const NOTIFICATION_EVENT_RECEIVERS: Readonly<Record<NotificationEvent, string>> = {
  REPORT_SUBMITTED: 'Plant Manager of the plant',
  EXCEPTION_RAISED: 'Plant Manager of the plant',
  REPORT_DECIDED: 'The person who entered it',
  LICENCE_DUE: 'Remind list on the license',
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
  LICENCE: 'License',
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

export const eventConfigSchema = z.object({
  enabled: z.boolean(),
  emailEnabled: z.boolean(),
  recipientAllRoles: z.boolean().optional(),
  recipientRoleIds: z.array(z.uuid()).max(50).optional(),
  recipientUserIds: z.array(z.uuid()).max(200).optional(),
  includeRemindList: z.boolean().optional(),
});
export type EventConfigInput = z.infer<typeof eventConfigSchema>;

/** “Who gets it” label for a configurable system notice. */
export function formatEventReceives(input: {
  recipientAllRoles: boolean;
  roleNames: readonly string[];
  userCount: number;
  includeRemindList: boolean;
}): string {
  const parts = [
    input.includeRemindList ? 'Remind list on the license' : null,
    input.recipientAllRoles ? 'All roles' : null,
    ...(input.recipientAllRoles ? [] : input.roleNames),
    input.userCount > 0
      ? `${String(input.userCount)} named ${input.userCount === 1 ? 'person' : 'people'}`
      : null,
  ].filter((part): part is string => Boolean(part));
  return parts.join(' · ');
}

/** `ALL` = “All roles” / “All plants”; absent = not chosen. */
const target = z
  .union([z.literal('ALL'), z.uuid()])
  .nullable()
  .optional();

export const customNoticeChannelsSchema = z
  .object({
    inApp: z.boolean().default(true),
    email: z.boolean().default(false),
    whatsapp: z.boolean().default(false),
  })
  .superRefine((c, ctx) => {
    if (!c.inApp && !c.email && !c.whatsapp) {
      ctx.addIssue({
        code: 'custom',
        path: ['inApp'],
        message: 'Select at least one channel',
      });
    }
  });
export type CustomNoticeChannels = z.infer<typeof customNoticeChannelsSchema>;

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
    channels: customNoticeChannelsSchema.optional(),
    scheduledAt: z.iso.datetime({ offset: true }).nullable().optional(),
    attachmentId: z.uuid().nullable().optional(),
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
    prefixes: ['Daily MIS submitted', 'Monthly MIS submitted'],
  },
  {
    event: 'EXCEPTION_RAISED',
    prefixes: ['Exception —', 'Daily Exception submitted'],
  },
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

/**
 * One filter choice per notice. Subjects that used to share one “or” label are split by the
 * subject the log already stores. Access changes and written notes stay out of this list.
 */
export const LOG_EVENT_CHOICES = [
  { value: 'DAILY_MIS_SUBMITTED', label: 'Daily MIS submitted', prefixes: ['Daily MIS submitted'] },
  { value: 'DAILY_MIS_APPROVED', label: 'Daily MIS approved', prefixes: ['Daily MIS Approved'] },
  { value: 'DAILY_MIS_RETURNED', label: 'Daily MIS returned', prefixes: ['Daily MIS Returned'] },
  {
    value: 'MONTHLY_MIS_SUBMITTED',
    label: 'Monthly MIS submitted',
    prefixes: ['Monthly MIS submitted'],
  },
  {
    value: 'MONTHLY_MIS_APPROVED',
    label: 'Monthly MIS approved',
    prefixes: ['Monthly MIS Approved'],
  },
  {
    value: 'MONTHLY_MIS_RETURNED',
    label: 'Monthly MIS returned',
    prefixes: ['Monthly MIS Returned'],
  },
  {
    value: 'DAILY_EXCEPTION_SUBMITTED',
    label: 'Daily Exception submitted',
    prefixes: ['Daily Exception submitted'],
  },
  {
    value: 'DAILY_EXCEPTION_FLAGGED',
    label: 'Daily Exception flagged',
    prefixes: ['Exception —'],
  },
  {
    value: 'LICENCE_DUE_SOON',
    label: 'License due',
    prefixes: ['Licence Due', 'Licence due', 'Calibration due', 'Licence and Calibration due'],
  },
  {
    value: 'LICENCE_EXPIRED',
    label: 'License expired',
    prefixes: [
      'Licence Expired',
      'Licence overdue',
      'Calibration overdue',
      'Licence and Calibration overdue',
    ],
  },
  {
    value: 'LICENCE_REMINDERS_SKIPPED',
    label: 'License reminders skipped',
    prefixes: ['Skipped licence reminders'],
  },
  {
    value: 'AUDIT_OVERDUE',
    label: 'Audit observation overdue',
    prefixes: ['Audit observation overdue'],
    matchEvent: 'AUDIT_OVERDUE',
  },
  {
    value: 'PASSWORD_OTP',
    label: 'Password code',
    prefixes: ['Password OTP'],
    matchEvent: 'PASSWORD_OTP',
  },
  { value: 'CUSTOM', label: 'Custom notice', prefixes: [] as readonly string[] },
] as const;
export type LogEventChoice = (typeof LOG_EVENT_CHOICES)[number]['value'];

/** The log screen's choices, plus the older combined event names so a previous screen still works. */
export const LOG_QUERY_EVENTS = [
  ...LOG_EVENT_CHOICES.map((choice) => choice.value),
  'REPORT_SUBMITTED',
  'EXCEPTION_RAISED',
  'REPORT_DECIDED',
  'LICENCE_DUE',
  'ACCESS_CHANGED',
  'PERSON_NOTE',
] as const;
export type LogQueryEvent = (typeof LOG_QUERY_EVENTS)[number];

/** The specific notice named by a log subject. */
export function logChoiceFromTitle(title: string): LogEventChoice | null {
  let best: { value: LogEventChoice; length: number } | null = null;
  for (const choice of LOG_EVENT_CHOICES) {
    for (const prefix of choice.prefixes) {
      if (title.startsWith(prefix) && (best === null || prefix.length > best.length)) {
        best = { value: choice.value, length: prefix.length };
      }
    }
  }
  return best?.value ?? null;
}

/** The name shown in the log's Event column. */
export function logEventLabelForRow(row: {
  title: string;
  category: string;
  event?: NotificationEvent | null;
}): string {
  if (row.category === 'CUSTOM') return 'Custom notice';
  const choice = logChoiceFromTitle(row.title);
  const named = LOG_EVENT_CHOICES.find((item) => item.value === choice);
  if (named) return named.label;
  const event = row.event ?? logEventFromTitle(row.title);
  if (!event) return '—';
  return NOTIFICATION_EVENT_LABEL[event];
}

/** True when this log row is the selected event, including a custom notice. */
export function logEventMatches(
  row: { title: string; category: string; event?: NotificationEvent | null },
  event: LogQueryEvent,
): boolean {
  if (event === 'CUSTOM') return row.category === 'CUSTOM';
  const choice = LOG_EVENT_CHOICES.find((item) => item.value === event);
  if (choice && choice.value !== 'CUSTOM') {
    if (logChoiceFromTitle(row.title) === choice.value) return true;
    return (
      'matchEvent' in choice &&
      row.event === choice.matchEvent &&
      logChoiceFromTitle(row.title) === null
    );
  }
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

/** Formats a log timestamp for the Timing (IST) column (`1 Dec, 10:00`). */
export function formatLogWhenIst(at: string | Date): string {
  const dt = at instanceof Date ? at : new Date(at);
  if (Number.isNaN(dt.getTime())) return '—';
  return formatInTimeZone(dt, IST_TIME_ZONE, 'd MMM, HH:mm');
}

/** Formats channel + send outcome for the Channels column (e.g. `Email failed`). */
export function formatLogChannelLabel(row: { channel: SendChannel; state: SendState }): string {
  const ch = row.channel === 'IN_APP' ? 'In-app' : row.channel === 'EMAIL' ? 'Email' : 'SMS';
  const st =
    row.state === 'SENT'
      ? 'sent'
      : row.state === 'FAILED'
        ? 'failed'
        : row.state === 'QUEUED'
          ? 'queued'
          : 'skipped';
  return `${ch} ${st}`;
}

/** Formats the Recipients column (`sentTo` with count when > 1). */
export function formatLogRecipients(row: { sentTo: string; recipientCount: number }): string {
  if (!row.sentTo) return '—';
  return row.recipientCount > 1
    ? `${row.sentTo} (${formatNumber(row.recipientCount, 0)})`
    : row.sentTo;
}

/** True when a universal search query matches any visible column of a notification log row. */
export function logSearchMatches(
  row: {
    at: string | Date;
    category: string;
    title: string;
    sentTo: string;
    recipientCount: number;
    channel: SendChannel;
    state: SendState;
    error: string | null;
    event?: NotificationEvent | null;
  },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const dt = row.at instanceof Date ? row.at : new Date(row.at);
  const fullIst = Number.isNaN(dt.getTime()) ? '' : formatDateTimeIst(dt);
  return [
    formatLogWhenIst(dt),
    fullIst,
    row.title,
    logEventLabelForRow(row),
    formatLogRecipients(row),
    formatLogChannelLabel(row),
    row.error ?? '',
  ].some((field) => field.toLowerCase().includes(needle));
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
  event: z.enum(LOG_QUERY_EVENTS).optional(),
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
