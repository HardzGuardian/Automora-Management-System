import { randomUUID } from "node:crypto";
import { config } from "dotenv";

config({ quiet: true });

async function main() {
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl || testUrl === process.env.DATABASE_URL) throw new Error("A separate TEST_DATABASE_URL is required");
  process.env.DATABASE_URL = testUrl;
  const [{ createCompany, createUser }, { deliver }, { processPendingNotificationEmails }, { db }, { notifications }, { eq }] = await Promise.all([
    import("../src/test/factories"),
    import("../src/modules/notifications/service"),
    import("../src/modules/notifications/email"),
    import("../src/db"),
    import("../src/db/schema"),
    import("drizzle-orm"),
  ]);
  const company = await createCompany();
  const recipient = await createUser(company.id);
  const subject = `Automora notification check ${randomUUID()}`;
  await deliver({
    type: "task.assigned",
    userIds: [recipient.id],
    entity: { type: "task", id: randomUUID() },
    eventKey: `mail-check:${randomUUID()}`,
    title: subject,
    body: "This is a local delivery check.",
  });
  const [inApp] = await db.select().from(notifications).where(eq(notifications.userId, recipient.id));
  if (!inApp || inApp.emailStatus !== "pending") throw new Error("In-app notification was not queued for email");
  const delivery = await processPendingNotificationEmails(10, company.id);
  if (delivery.sent !== 1 || delivery.failures.length > 0) throw new Error("SMTP notification delivery failed");
  const response = await fetch("http://127.0.0.1:8025/api/v1/messages");
  if (!response.ok) throw new Error("Mailpit inbox could not be checked");
  const inbox = await response.json() as { messages?: { Subject?: string }[] };
  if (!inbox.messages?.some((m) => m.Subject === subject)) throw new Error("Mailpit did not capture the notification email");
  process.stdout.write("In-app notification created and its email arrived in Mailpit.\n");
}

main().catch((error: unknown) => {
  process.stderr.write(`Notification email check failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
