import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/db";
import { roles, userRoles } from "@/db/schema";
import { loadActor } from "@/lib/auth/load-actor";
import { todayInTz } from "@/lib/dates";
import { ALL_PERMISSION_KEYS, SYSTEM_ROLES } from "@/lib/permissions";
import { createCompany, createEmployee, createUser, grantPermissions } from "@/test/factories";
import { createTask } from "./service";
import { calendarRevision, calendarWork, canAccessCalendarUpdateFile, postCalendarUpdate } from "./calendar";

async function setupCalendarWorld() {
  const company = await createCompany();

  const adminUser = await createUser(company.id, { name: "Admin User" });
  await createEmployee(company.id, { userId: adminUser.id, fullName: "Admin User" });
  await grantPermissions(company.id, adminUser.id, ALL_PERMISSION_KEYS, "Super Admin");
  const admin = await loadActor(adminUser.id);

  const emp1User = await createUser(company.id, { name: "Emp One" });
  await createEmployee(company.id, { userId: emp1User.id, fullName: "Emp One" });
  await grantPermissions(company.id, emp1User.id, SYSTEM_ROLES.Employee, "Employee");
  const emp1 = await loadActor(emp1User.id);

  const emp2User = await createUser(company.id, { name: "Emp Two" });
  await createEmployee(company.id, { userId: emp2User.id, fullName: "Emp Two" });
  const [empRole] = await db
    .select({ id: roles.id })
    .from(roles)
    .where(and(eq(roles.companyId, company.id), eq(roles.name, "Employee")));
  await db.insert(userRoles).values({ userId: emp2User.id, roleId: empRole.id, companyId: company.id });
  const emp2 = await loadActor(emp2User.id);

  return { company, admin, emp1, emp2 };
}

describe("custom calendar updates", () => {
  it("shows an undated assignment only to its assignee and changes their revision", async () => {
    const { admin, emp1, emp2 } = await setupCalendarWorld();
    const before = await calendarRevision(emp1);
    const other = await calendarRevision(emp2);
    await createTask(admin, { title: "Weekly report", assigneeIds: [emp1.employeeId!] });
    const today = todayInTz(emp1.timezone);
    expect(await calendarRevision(emp1)).not.toBe(before);
    expect(await calendarRevision(emp2)).toBe(other);
    expect((await calendarWork(emp1, today.slice(0,7))).work).toMatchObject([{ assignedDay: today, due: null }]);
    expect((await calendarWork(emp2, today.slice(0,7))).work).toEqual([]);
  });

  it("lets an employee post a custom update with text and optional file without selecting a project/task", async () => {
    const { admin, emp1, emp2 } = await setupCalendarWorld();
    const month = todayInTz(emp1.timezone).slice(0, 7);

    const posted = await postCalendarUpdate(emp1, {
      body: "Prepared client onboarding checklist",
      file: { name: "notes.txt", mime: "text/plain", bytes: Buffer.from("Checklist notes") },
    });
    expect(posted.id).toBeTruthy();

    const emp1Cal = await calendarWork(emp1, month);
    expect(emp1Cal.updates).toHaveLength(1);
    expect(emp1Cal.updates[0]).toMatchObject({
      taskId: null,
      title: "Custom update",
      body: "Prepared client onboarding checklist",
      fileName: "notes.txt",
    });
    const fileId = emp1Cal.updates[0].fileId!;
    expect(fileId).toBeTruthy();

    // Super Admin sees the custom update and can download its file; another employee cannot.
    const adminCal = await calendarWork(admin, month);
    expect(adminCal.updates.some((u) => u.id === posted.id)).toBe(true);
    const emp2Cal = await calendarWork(emp2, month);
    expect(emp2Cal.updates).toHaveLength(0);

    expect(await canAccessCalendarUpdateFile(emp1, { id: fileId, companyId: emp1.companyId })).toBe(true);
    expect(await canAccessCalendarUpdateFile(admin, { id: fileId, companyId: admin.companyId })).toBe(true);
    expect(await canAccessCalendarUpdateFile(emp2, { id: fileId, companyId: emp2.companyId })).toBe(false);
  });

  it("rejects empty custom updates", async () => {
    const { emp1 } = await setupCalendarWorld();
    await expect(postCalendarUpdate(emp1, { body: "   " })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
