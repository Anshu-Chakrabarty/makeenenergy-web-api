import { Inject, Injectable, Logger } from '@nestjs/common';
import { ENV } from '../../config/config.module';
import type { Env } from '../../config/env.schema';
import { EMAIL_PROVIDER, type EmailProvider } from '../../infra/messaging/messaging';
import { PrismaService } from '../../prisma/prisma.service';
import { SYSTEM_ACTOR } from './daily-notices';
import { emailFitsAttachment } from './email-size';

const BATCH = 20;

/**
 * Email outbox (NOTIF-C2, D-118). A notice whose event has Email On is logged QUEUED in the same
 * transaction as the notice; this dispatcher sends it after commit. Rows are claimed with
 * `FOR UPDATE SKIP LOCKED`, so several API servers never send the same email twice.
 * One failed recipient does not stop the others.
 */
@Injectable()
export class EmailOutbox {
  private readonly log = new Logger(EmailOutbox.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Send up to one batch of queued emails; returns how many log rows were handled. */
  async flush(): Promise<number> {
    return this.prisma.runAs(SYSTEM_ACTOR, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; notification_id: string | null }[]>`
        SELECT id, notification_id FROM notification_send_log
         WHERE state = 'QUEUED' AND channel = 'EMAIL'
         ORDER BY at
         LIMIT ${BATCH}
         FOR UPDATE SKIP LOCKED`;
      for (const row of rows) {
        const n = row.notification_id
          ? await tx.notification.findUnique({
              where: { id: row.notification_id },
              include: {
                recipients: { include: { user: { select: { email: true } } } },
                files: true,
              },
            })
          : null;
        if (!n) {
          await tx.notificationSendLog.update({
            where: { id: row.id },
            data: { state: 'SKIPPED', error: 'Notice no longer exists' },
          });
          continue;
        }
        const file = n.files[0];
        const baseText = `${n.body}\n\nOpen the MAKEEN FM Portal to see it.`;
        const link = `${this.env.WEB_ORIGIN.replace(/\/$/, '')}/notifications?download=${n.id}`;
        const attach =
          file && emailFitsAttachment(file.sizeBytes, baseText, n.title)
            ? [
                {
                  fileName: file.fileName,
                  contentType: file.mimeType,
                  content: Buffer.from(file.content),
                },
              ]
            : undefined;
        const text =
          file && !attach
            ? `${baseText}\n\nThe file is too large to attach. Sign in to download it:\n${link}`
            : file
              ? `${baseText}\n\nAttached: ${file.fileName}`
              : baseText;
        let failed = 0;
        let lastError = '';
        for (const r of n.recipients) {
          try {
            await this.email.send({
              to: r.user.email,
              subject: n.title,
              text,
              ...(attach ? { attachments: attach } : {}),
            });
          } catch (e: unknown) {
            failed += 1;
            lastError = e instanceof Error ? e.message : String(e);
          }
        }
        await tx.notificationSendLog.update({
          where: { id: row.id },
          data:
            failed === 0
              ? { state: 'SENT', at: new Date() }
              : {
                  state: 'FAILED',
                  at: new Date(),
                  error:
                    `${String(failed)} of ${String(n.recipients.length)} failed: ${lastError}`.slice(
                      0,
                      500,
                    ),
                },
        });
        if (failed > 0) this.log.warn(`Email for notice ${n.id}: ${String(failed)} failed`);
      }
      return rows.length;
    });
  }
}
