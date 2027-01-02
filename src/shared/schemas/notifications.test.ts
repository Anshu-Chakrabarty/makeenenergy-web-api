// MAKEEN domain contract — identical copy in api/src/shared and web/src/shared.
// Edit both copies together; CI (contract.yml) fails if they differ. See DECISIONS D-49.

import {
  INBOX_DEFAULT_DAYS,
  NOTICE_TOPICS,
  NOTICE_TOPIC_LABEL,
  NOTIFICATION_EVENT_LABEL,
  NOTIFICATION_MESSAGES,
  customNoticeSchema,
  eventConfigSchema,
  formatEventReceives,
  inboxQuerySchema,
  isConfigurableNoticeEvent,
  lastDaysRange,
  logEventMatches,
  noticeHref,
  noticeTopic,
  personNoteSchema,
  replySchema,
  sendLogQuerySchema,
} from './notifications';

const ID = '0190a000-0000-7000-8000-000000000001';

function issues(r: {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}) {
  return Object.fromEntries((r.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]));
}

describe('custom notice (NOTIF-S1…S8)', () => {
  const base = { customCategory: 'Safety', title: 'Drill', message: 'This week' };

  it('needs a role, a plant or named people', () => {
    expect(issues(customNoticeSchema.safeParse(base))['roleId']).toBe(
      NOTIFICATION_MESSAGES.targetRequired,
    );
    expect(customNoticeSchema.safeParse({ ...base, roleId: 'ALL' }).success).toBe(true);
    expect(customNoticeSchema.safeParse({ ...base, plantId: ID }).success).toBe(true);
    expect(customNoticeSchema.safeParse({ ...base, userIds: [ID] }).success).toBe(true);
  });

  it('needs a category, a title and a message; buttons default off', () => {
    const r = customNoticeSchema.safeParse({ roleId: 'ALL', title: ' ', message: '' });
    const m = issues(r);
    expect(m['customCategory']).toBe(NOTIFICATION_MESSAGES.categoryRequired);
    expect(m['title']).toBe(NOTIFICATION_MESSAGES.titleRequired);
    expect(m['message']).toBe(NOTIFICATION_MESSAGES.messageRequired);
    expect(customNoticeSchema.parse({ ...base, roleId: 'ALL' })).toMatchObject({
      canAcknowledge: false,
      canReply: false,
      userIds: [],
    });
  });

  it('accepts an uploaded attachment id', () => {
    expect(
      customNoticeSchema.safeParse({ ...base, roleId: 'ALL', attachmentId: ID }).success,
    ).toBe(true);
  });
});

describe('inbox, notes and replies', () => {
  it('filters default to All and are checked', () => {
    expect(inboxQuerySchema.parse({})).toMatchObject({ filter: 'ALL', page: 1, pageSize: 30 });
    expect(inboxQuerySchema.safeParse({ filter: 'EVERYTHING' }).success).toBe(false);
    expect(inboxQuerySchema.safeParse({ filter: 'TO_ACKNOWLEDGE' }).success).toBe(false);
    expect(inboxQuerySchema.safeParse({ filter: 'READ', topic: 'AUDIT' }).success).toBe(true);
    expect(inboxQuerySchema.safeParse({ topic: 'SAFETY' }).success).toBe(false);
  });

  it('the date range takes real dates, To not before From', () => {
    expect(inboxQuerySchema.safeParse({ from: '2026-10-01', to: '2026-10-31' }).success).toBe(true);
    expect(inboxQuerySchema.safeParse({ from: '01-10-2026' }).success).toBe(false);
    expect(issues(inboxQuerySchema.safeParse({ from: '2026-10-31', to: '2026-10-01' }))['to']).toBe(
      NOTIFICATION_MESSAGES.toBeforeFrom,
    );
  });

  it('the default range is the last 30 IST days, today included', () => {
    expect(lastDaysRange(INBOX_DEFAULT_DAYS, '2026-12-01')).toEqual({
      from: '2026-11-02',
      to: '2026-12-01',
    });
    expect(lastDaysRange(1, '2026-12-01')).toEqual({ from: '2026-12-01', to: '2026-12-01' });
  });

  it('topics come from the linked row; anything else is Other', () => {
    expect(noticeTopic('daily_mis')).toBe('MIS');
    expect(noticeTopic('monthly_mis')).toBe('MIS');
    expect(noticeTopic('daily_exception')).toBe('EXCEPTION');
    expect(noticeTopic('licence')).toBe('LICENCE');
    expect(noticeTopic('audit')).toBe('AUDIT');
    expect(noticeTopic('plant')).toBe('OTHER');
    expect(noticeTopic('notification')).toBe('OTHER');
    expect(noticeTopic(null)).toBe('OTHER');
    expect(NOTICE_TOPICS.map((t) => NOTICE_TOPIC_LABEL[t])).toEqual([
      'MIS',
      'Exceptions',
      'License',
      'Audit',
      'Other',
    ]);
  });

  it('a note needs a person and a message; a reply needs text', () => {
    expect(issues(personNoteSchema.safeParse({ toUserId: ID, message: ' ' }))['message']).toBe(
      NOTIFICATION_MESSAGES.messageRequired,
    );
    expect(replySchema.safeParse({ text: '' }).success).toBe(false);
    expect(replySchema.parse({ text: '  Done  ' }).text).toBe('Done');
  });

  it('the send log filters by real dates', () => {
    expect(sendLogQuerySchema.safeParse({ from: '2026-10-01', to: '2026-10-16' }).success).toBe(
      true,
    );
    expect(sendLogQuerySchema.safeParse({ from: '16-10-2026' }).success).toBe(false);
    expect(
      sendLogQuerySchema.safeParse({
        event: 'DAILY_MIS_SUBMITTED',
        role: 'Plant Manager',
        plantId: ID,
        failedOnly: 'true',
      }).success,
    ).toBe(true);
    expect(sendLogQuerySchema.safeParse({ event: 'LICENCE_DUE' }).success).toBe(true);
  });

  it('keeps Daily MIS and Daily Exception as separate log filters', () => {
    const daily = {
      title: 'Daily MIS submitted — HPCL Barhi 2026-11-01',
      category: 'SYSTEM',
      event: 'REPORT_SUBMITTED' as const,
    };
    const exception = {
      title: 'Daily Exception submitted — HPCL Barhi 2026-11-01',
      category: 'SYSTEM',
      event: 'REPORT_SUBMITTED' as const,
    };
    expect(logEventMatches(daily, 'DAILY_MIS_SUBMITTED')).toBe(true);
    expect(logEventMatches(daily, 'DAILY_EXCEPTION_SUBMITTED')).toBe(false);
    expect(logEventMatches(exception, 'DAILY_EXCEPTION_SUBMITTED')).toBe(true);
    expect(logEventMatches(exception, 'DAILY_MIS_SUBMITTED')).toBe(false);
  });
});

describe('noticeHref (NOTIF-2: the exact row)', () => {
  it('links each kind of row to its page', () => {
    expect(noticeHref('daily_mis', ID)).toBe(`/daily-mis/${ID}`);
    expect(noticeHref('monthly_mis', ID)).toBe(`/monthly-mis/${ID}`);
    expect(noticeHref('daily_exception', ID)).toBe(`/daily-exceptions/${ID}`);
    expect(noticeHref('licence', ID)).toBe(`/licences/${ID}`);
    expect(noticeHref('audit', ID)).toBe(`/audit/${ID}`);
    expect(noticeHref('plant', ID)).toBe(`/plant-master/${ID}`);
    expect(noticeHref('notification', ID)).toBe(`/notifications/${ID}`);
    expect(noticeHref('unknown', ID)).toBeNull();
    expect(noticeHref(null, null)).toBeNull();
  });

  it('names the events in plain language, without numbers', () => {
    expect(Object.values(NOTIFICATION_EVENT_LABEL)).toEqual([
      'Report submitted',
      'Daily Exception flagged',
      'Report decision',
      'License reminder',
      'Audit observation overdue',
      'Access changed',
      'Password code',
      'Written note',
    ]);
  });
});

describe('system notice recipients', () => {
  it('lets Admin save roles and people, and still accepts the old switch-only body', () => {
    expect(eventConfigSchema.parse({ enabled: true, emailEnabled: false })).toEqual({
      enabled: true,
      emailEnabled: false,
    });
    expect(
      eventConfigSchema.parse({
        enabled: true,
        emailEnabled: true,
        recipientAllRoles: false,
        recipientRoleIds: [ID],
        recipientUserIds: [ID],
        includeRemindList: true,
      }),
    ).toMatchObject({ recipientRoleIds: [ID], includeRemindList: true });
    expect(isConfigurableNoticeEvent('AUDIT_OVERDUE')).toBe(true);
    expect(isConfigurableNoticeEvent('PERSON_NOTE')).toBe(false);
    expect(
      formatEventReceives({
        recipientAllRoles: false,
        roleNames: ['Plant Manager', 'Admin'],
        userCount: 1,
        includeRemindList: true,
      }),
    ).toBe('Remind list on the license · Plant Manager · Admin · 1 named person');
  });
});
