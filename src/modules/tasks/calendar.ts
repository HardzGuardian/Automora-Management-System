import { canUseCalendar } from "@/lib/permissions/calendar";
import { DomainError } from "@/lib/errors";
import "server-only";
import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { employees, files, projects, taskAssignees, taskAttachments, taskComments, tasks, user } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { projectScope, taskScope } from "@/lib/permissions";

export async function calendarWork(actor: Actor, month: string) {
  if (!canUseCalendar(actor)) throw new DomainError("FORBIDDEN", "Calendar access requires an employee or administrator account.");
  const mine = actor.roles.includes("Super Admin") ? undefined : sql`exists (
    select 1 from task_assignees a where a.task_id = ${tasks.id} and a.employee_id = ${actor.employeeId}
  )`;
  const visible = and(taskScope(actor), mine, isNull(tasks.archivedAt));
  const localDate = (date: SQL) => sql<string>`to_char(${date} at time zone ${actor.timezone}, 'YYYY-MM-DD')`;
  const posted = localDate(sql`${taskComments.createdAt}`);
  const uploaded = localDate(sql`${taskAttachments.createdAt}`);
  const [work, deadlines, notes, documents] = await Promise.all([
    db.select({
      id: tasks.id, title: tasks.title, code: tasks.taskCode, status: tasks.status,
      completedAt: tasks.completedAt, completedDay: localDate(sql`${tasks.completedAt}`),
      completedBy: user.name,
      start: tasks.startDate, due: tasks.dueDate, project: projects.name,
      people: sql<string | null>`(select string_agg(distinct ${employees.fullName}, ', ')
        from ${taskAssignees} join ${employees} on ${employees.id} = ${taskAssignees.employeeId}
        where ${taskAssignees.taskId} = ${tasks.id} and ${employees.companyId} = ${actor.companyId})`,
    }).from(tasks).leftJoin(user, and(eq(user.id, tasks.completedBy), eq(user.companyId, actor.companyId))).leftJoin(projects, and(eq(tasks.projectId, projects.id), projectScope(actor)))
      .where(visible).orderBy(asc(tasks.dueDate), asc(tasks.title)),
    db.select({ id: projects.id, title: projects.name, due: projects.dueDate, status: projects.status })
      .from(projects).where(and(projectScope(actor), isNull(projects.archivedAt))).orderBy(asc(projects.name)),
    db.select({ id: taskComments.id, taskId: tasks.id, title: tasks.title, author: user.name,
      date: posted, body: taskComments.body, at: taskComments.createdAt })
      .from(taskComments).innerJoin(tasks, eq(tasks.id, taskComments.taskId)).innerJoin(user, eq(user.id, taskComments.authorId))
      .where(and(visible, eq(taskComments.companyId, actor.companyId), isNull(taskComments.deletedAt),
        sql`${posted} like ${month + "%"}`)).orderBy(desc(taskComments.createdAt)),
    db.select({ id: taskAttachments.id, taskId: tasks.id, title: tasks.title, author: user.name,
      date: uploaded, body: files.originalName, fileId: files.id, at: taskAttachments.createdAt })
      .from(taskAttachments).innerJoin(tasks, eq(tasks.id, taskAttachments.taskId))
      .innerJoin(files, and(eq(files.id, taskAttachments.fileId), eq(files.companyId, actor.companyId)))
      .leftJoin(user, eq(user.id, files.uploadedBy))
      .where(and(visible, eq(taskAttachments.companyId, actor.companyId), isNull(taskAttachments.deletedAt),
        sql`${uploaded} like ${month + "%"}`)).orderBy(desc(taskAttachments.createdAt)),
  ]);
  return { work, deadlines, updates: [...notes, ...documents].sort((a,b) => b.at.getTime() - a.at.getTime()) };
}
