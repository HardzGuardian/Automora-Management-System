import "server-only";
import { and, asc, eq, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { notifications, user } from "@/db/schema";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";
import { hrefFor } from "./service";

export type EmailDeliveryResult = { queued: number; sent: number; skipped: number; failures: { notificationId: string; message: string }[] };

/** Delivers queued task/project mail. Claims each row before SMTP so concurrent workers do not send it twice. */
export async function processPendingNotificationEmails(limit = 50, companyId?: string, notificationId?: string): Promise<EmailDeliveryResult> {
  const now = new Date();
  const retryAt = new Date(now.getTime() - 5 * 60_000);
  const staleAt = new Date(now.getTime() - 10 * 60_000);
  const eligible = or(
    eq(notifications.emailStatus, "pending"),
    and(eq(notifications.emailStatus, "failed"), lte(notifications.emailLastAttemptAt, retryAt)),
    and(eq(notifications.emailStatus, "sending"), lte(notifications.emailLastAttemptAt, staleAt)),
  );
  const rows = await db
    .select({ notification: notifications, email: user.email, banned: user.banned })
    .from(notifications)
    .innerJoin(user, eq(user.id, notifications.userId))
    .where(and(companyId ? eq(notifications.companyId, companyId) : undefined, notificationId ? eq(notifications.id, notificationId) : undefined, eligible))
    .orderBy(asc(notifications.createdAt), asc(notifications.id))
    .limit(Math.min(Math.max(limit, 1), 100));
  const result: EmailDeliveryResult = { queued: rows.length, sent: 0, skipped: 0, failures: [] };

  for (const { notification: row, email, banned } of rows) {
    const [claimed] = await db.update(notifications)
      .set({ emailStatus: "sending", emailAttempts: sql`${notifications.emailAttempts} + 1`, emailLastAttemptAt: new Date() })
      .where(and(eq(notifications.id, row.id), eligible))
      .returning({ id: notifications.id });
    if (!claimed) continue;
    if (banned || !email) {
      await db.update(notifications).set({ emailStatus: "skipped" }).where(eq(notifications.id, row.id));
      result.skipped++;
      continue;
    }
    const href = hrefFor(row.entityType, row.entityId);
    const link = href ? new URL(href, env.APP_URL).toString() : null;
    try {
      await sendEmail({
        companyId: row.companyId,
        to: email,
        subject: row.title,
        text: `${row.title}\n\n${row.body ? `${row.body}\n\n` : ""}${link ? `Open in Automora: ${link}\n` : ""}`,
      });
      await db.update(notifications).set({ emailStatus: "sent", emailSentAt: new Date() }).where(eq(notifications.id, row.id));
      result.sent++;
    } catch {
      await db.update(notifications).set({ emailStatus: "failed" }).where(eq(notifications.id, row.id));
      result.failures.push({ notificationId: row.id, message: "SMTP delivery failed" });
    }
  }
  return result;
}
