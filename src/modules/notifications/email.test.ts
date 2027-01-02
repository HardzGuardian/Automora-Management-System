import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { notifications } from "@/db/schema";
import { sendEmail } from "@/lib/email/send";
import { createCompany, createUser, grantPermissions } from "@/test/factories";
import { processPendingNotificationEmails } from "./email";
import { deliver } from "./service";

vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));
const send = vi.mocked(sendEmail);

beforeEach(() => send.mockReset().mockResolvedValue({ messageId: "test-message" }));

describe("notification email queue", () => {
  it("emails task and project recipients once, including a link, while leaving finance in-app", async () => {
    const company = await createCompany();
    const recipient = await createUser(company.id);
    await grantPermissions(company.id, recipient.id, ["finance.notifications.receive"], "Finance recipient");
    const event = (type: string, id: string) => ({ type, userIds: [recipient.id], entity: { type: type.split(".")[0], id }, eventKey: `${type}:${id}`, title: `Notice ${type}`, body: "Due soon" });
    await deliver(event("task.due_soon", "11111111-1111-4111-8111-111111111111"));
    await deliver(event("project.due_soon", "22222222-2222-4222-8222-222222222222"));
    await deliver(event("invoice.due", "33333333-3333-4333-8333-333333333333"));
    const first = await processPendingNotificationEmails(50, company.id);
    expect(first).toMatchObject({ sent: 2, failures: [] });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].text).toContain("/tasks/11111111-1111-4111-8111-111111111111");
    expect(send.mock.calls[1][0].text).toContain("/projects/22222222-2222-4222-8222-222222222222");
    expect((await processPendingNotificationEmails(50, company.id)).sent).toBe(0);
    const rows = await db.select().from(notifications).where(eq(notifications.userId, recipient.id));
    expect(rows.map((r) => r.emailStatus).sort()).toEqual(["sent", "sent", null].sort());
  });

  it("dispatches only the new assignment after commit and ignores duplicate events", async () => {
    const company = await createCompany();
    const recipient = await createUser(company.id);
    const jobs: Array<() => Promise<void>> = [];
    const schedule = (job: () => Promise<void>) => { jobs.push(job); };
    const event = { type: "task.assigned", userIds: [recipient.id], entity: { type: "task", id: "11111111-1111-4111-8111-111111111111" }, eventKey: "assignment", title: "New assignment" };
    await deliver({ ...event, eventKey: "older", title: "Older notification" });
    await deliver(event, schedule);
    await deliver(event, schedule);
    expect(jobs).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
    await Promise.all([jobs[0](), jobs[0]()]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ subject: event.title, companyId: company.id }));
    const rows = await db.select().from(notifications).where(eq(notifications.userId, recipient.id));
    expect(rows.find(row => row.title === event.title)?.emailStatus).toBe("sent");
    expect(rows.find(row => row.title !== event.title)?.emailStatus).toBe("pending");
  });

  it("retains failed mail for retry without losing the in-app notification", async () => {
    const company = await createCompany();
    const recipient = await createUser(company.id);
    await deliver({ type: "task.assigned", userIds: [recipient.id], entity: { type: "task", id: "11111111-1111-4111-8111-111111111111" }, eventKey: "task:retry", title: "Assigned" });
    send.mockRejectedValueOnce(new Error("SMTP unavailable"));
    expect((await processPendingNotificationEmails(50, company.id)).failures).toHaveLength(1);
    const [row] = await db.select().from(notifications).where(eq(notifications.userId, recipient.id));
    expect(row).toMatchObject({ emailStatus: "failed", emailAttempts: 1 });
    await db.update(notifications).set({ emailLastAttemptAt: new Date(Date.now() - 6 * 60_000) }).where(eq(notifications.id, row.id));
    expect((await processPendingNotificationEmails(50, company.id)).sent).toBe(1);
    expect((await db.select().from(notifications).where(eq(notifications.id, row.id)))[0]).toMatchObject({ emailStatus: "sent", emailAttempts: 2 });
  });
});
