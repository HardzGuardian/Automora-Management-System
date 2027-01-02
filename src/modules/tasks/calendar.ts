import "server-only";
import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "@/db";
import { calendarUpdates, employees, files, projects, taskAssignees, taskAttachments, taskComments, tasks, user } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { projectScope, requirePermission, taskScope } from "@/lib/permissions";
import { canUseCalendar } from "@/lib/permissions/calendar";
import { audit } from "@/modules/audit";
import { purgeObjects, removeFileRow, saveUpload, type FileAccessChecker } from "@/modules/files";

export type CalendarUpdateRow = {
  id: string;
  taskId: string | null;
  title: string;
  author: string | null;
  date: string;
  body: string | null;
  fileId: string | null;
  fileName: string | null;
  at: Date;
};

export async function calendarRevision(actor: Actor) {
  if (!canUseCalendar(actor)) throw new DomainError("FORBIDDEN", "Calendar access denied");
  const admin = actor.roles.includes("Super Admin");
  const [row] = await db.select({
    version: sql<string>`concat_ws('|', count(*), max(${tasks.updatedAt}), max(${taskAssignees.assignedAt}))`,
  }).from(tasks)
    .leftJoin(taskAssignees, and(eq(taskAssignees.taskId, tasks.id), eq(taskAssignees.companyId, tasks.companyId)))
    .where(and(taskScope(actor), isNull(tasks.archivedAt),
      admin ? undefined : eq(taskAssignees.employeeId, actor.employeeId!)));
  return row.version;
}

export async function calendarWork(actor: Actor, month: string) {
  if (!canUseCalendar(actor)) throw new DomainError("FORBIDDEN", "Calendar access requires an employee or administrator account.");
  const isAdmin = actor.roles.includes("Super Admin");
  const mine = isAdmin
    ? undefined
    : sql`exists (
    select 1 from task_assignees a where a.task_id = ${tasks.id} and a.employee_id = ${actor.employeeId}
  )`;
  const visible = and(taskScope(actor), mine, isNull(tasks.archivedAt));
  const localDate = (date: SQL) => sql<string>`to_char(${date} at time zone ${actor.timezone}, 'YYYY-MM-DD')`;
  const posted = localDate(sql`${taskComments.createdAt}`);
  const uploaded = localDate(sql`${taskAttachments.createdAt}`);
  const customPosted = localDate(sql`${calendarUpdates.createdAt}`);
  const customWhere = and(
    eq(calendarUpdates.companyId, actor.companyId),
    isNull(calendarUpdates.deletedAt),
    isAdmin ? undefined : eq(calendarUpdates.authorId, actor.userId),
    sql`${customPosted} like ${month + "%"}`,
  );

  const [work, deadlines, notes, documents, customRows] = await Promise.all([
    db
      .select({
        id: tasks.id,
        title: tasks.title,
        code: tasks.taskCode,
        status: tasks.status,
        completedAt: tasks.completedAt,
        completedDay: localDate(sql`${tasks.completedAt}`),
        completedBy: user.name,
        start: tasks.startDate,
        assignedDay: localDate(sql`(select max(${taskAssignees.assignedAt}) from ${taskAssignees}
          where ${taskAssignees.taskId} = ${tasks.id} and ${taskAssignees.companyId} = ${actor.companyId}
          ${isAdmin ? sql`` : sql`and ${taskAssignees.employeeId} = ${actor.employeeId}`})`),
        due: tasks.dueDate,
        project: projects.name,
        people: sql<string | null>`(select string_agg(distinct ${employees.fullName}, ', ')
        from ${taskAssignees} join ${employees} on ${employees.id} = ${taskAssignees.employeeId}
        where ${taskAssignees.taskId} = ${tasks.id} and ${employees.companyId} = ${actor.companyId})`,
      })
      .from(tasks)
      .leftJoin(user, and(eq(user.id, tasks.completedBy), eq(user.companyId, actor.companyId)))
      .leftJoin(projects, and(eq(tasks.projectId, projects.id), projectScope(actor)))
      .where(visible)
      .orderBy(asc(tasks.dueDate), asc(tasks.title)),
    db
      .select({ id: projects.id, title: projects.name, due: projects.dueDate, status: projects.status })
      .from(projects)
      .where(and(projectScope(actor), isNull(projects.archivedAt)))
      .orderBy(asc(projects.name)),
    db
      .select({
        id: taskComments.id,
        taskId: tasks.id,
        title: tasks.title,
        author: user.name,
        date: posted,
        body: taskComments.body,
        at: taskComments.createdAt,
      })
      .from(taskComments)
      .innerJoin(tasks, eq(tasks.id, taskComments.taskId))
      .innerJoin(user, eq(user.id, taskComments.authorId))
      .where(and(visible, eq(taskComments.companyId, actor.companyId), isNull(taskComments.deletedAt), sql`${posted} like ${month + "%"}`))
      .orderBy(desc(taskComments.createdAt)),
    db
      .select({
        id: taskAttachments.id,
        taskId: tasks.id,
        title: tasks.title,
        author: user.name,
        date: uploaded,
        body: files.originalName,
        fileId: files.id,
        at: taskAttachments.createdAt,
      })
      .from(taskAttachments)
      .innerJoin(tasks, eq(tasks.id, taskAttachments.taskId))
      .innerJoin(files, and(eq(files.id, taskAttachments.fileId), eq(files.companyId, actor.companyId)))
      .leftJoin(user, eq(user.id, files.uploadedBy))
      .where(and(visible, eq(taskAttachments.companyId, actor.companyId), isNull(taskAttachments.deletedAt), sql`${uploaded} like ${month + "%"}`))
      .orderBy(desc(taskAttachments.createdAt)),
    db
      .select({
        id: calendarUpdates.id,
        author: user.name,
        date: customPosted,
        body: calendarUpdates.body,
        fileId: calendarUpdates.fileId,
        fileName: files.originalName,
        at: calendarUpdates.createdAt,
      })
      .from(calendarUpdates)
      .innerJoin(user, eq(user.id, calendarUpdates.authorId))
      .leftJoin(files, and(eq(files.id, calendarUpdates.fileId), eq(files.companyId, actor.companyId)))
      .where(customWhere)
      .orderBy(desc(calendarUpdates.createdAt)),
  ]);

  const updates: CalendarUpdateRow[] = [
    ...notes.map((n) => ({ ...n, fileId: null, fileName: null })),
    ...documents.map((d) => ({ ...d, body: null, fileName: d.body })),
    ...customRows.map((c) => ({ ...c, taskId: null, title: "Custom update" })),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());

  return { work, deadlines, updates };
}

const bodySchema = z.string().trim().max(4000);

export async function postCalendarUpdate(
  actor: Actor,
  input: { body?: string; file?: { name: string; mime: string; bytes: Buffer } },
): Promise<{ id: string }> {
  if (!canUseCalendar(actor)) throw new DomainError("FORBIDDEN", "Calendar access requires an employee or administrator account.");
  const text = bodySchema.parse(input.body ?? "");
  if (!text && !input.file) throw new DomainError("VALIDATION", "Write an update or attach a file.");
  if (text) requirePermission(actor, "tasks.comment");
  if (input.file) requirePermission(actor, "tasks.attach");

  const savedFile = input.file ? await saveUpload(actor, input.file) : null;
  try {
    return await withTransaction(async (tx) => {
      const [row] = await tx
        .insert(calendarUpdates)
        .values({
          companyId: actor.companyId,
          authorId: actor.userId,
          body: text || null,
          fileId: savedFile?.id ?? null,
        })
        .returning({ id: calendarUpdates.id });
      await audit.record(tx, {
        actor,
        entity: "calendar_update",
        entityId: row.id,
        action: "calendar.update_posted",
        after: { hasBody: Boolean(text), fileId: savedFile?.id ?? null },
      });
      return row;
    });
  } catch (e) {
    if (savedFile) {
      const key = await withTransaction((tx) => removeFileRow(tx, actor, savedFile.id)).catch(() => null);
      if (key) await purgeObjects([key]);
    }
    throw e;
  }
}

export const canAccessCalendarUpdateFile: FileAccessChecker = async (actor, file) => {
  if (!canUseCalendar(actor)) return false;
  const [row] = await db
    .select({ authorId: calendarUpdates.authorId })
    .from(calendarUpdates)
    .where(and(eq(calendarUpdates.fileId, file.id), eq(calendarUpdates.companyId, file.companyId), isNull(calendarUpdates.deletedAt)))
    .limit(1);
  if (!row) return false;
  return actor.roles.includes("Super Admin") || row.authorId === actor.userId;
};
