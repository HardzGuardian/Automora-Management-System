import "server-only";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { requirePermission } from "@/lib/permissions";
import { updateFinancialAccount, updatePayee } from "@/modules/finance";
import { restoreService, updateServiceCategory, updateTemplate } from "@/modules/quotations";
import { expenses, payees, financialAccounts, services, serviceCategories, quotationTemplates, clientNotes, clients, departments, employees, files, projectDocuments, projects, taskAttachments, taskComments, tasks, teams } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { unarchiveClient } from "@/modules/clients";
import { changeProjectStatus } from "@/modules/projects";
import { unarchiveTask } from "@/modules/tasks";
import { restoreDepartment, restoreTeam } from "@/modules/teams";
import { audit } from "@/modules/audit";
import { logTaskActivity } from "@/modules/tasks";

export type RecycleItem = { type: "expense" | "payee" | "financial_account" | "service" | "service_category" | "quotation_template" | "employee" | "client" | "project" | "task" | "team" | "department" | "task_comment" | "task_document" | "project_document" | "client_note"; id: string; code: string | null; name: string; archivedAt: Date };

function requireAdmin(actor: Actor) {
  if (!actor.roles.includes("Super Admin")) throw new DomainError("FORBIDDEN", "Only administrators can access the recycle bin");
}

/** Archived business records remain in their original tables, with all related history intact. */
export async function listRecycleBin(actor: Actor): Promise<RecycleItem[]> {
  requireAdmin(actor);
  const company = actor.companyId;
  const [employeeRows, clientRows, projectRows, taskRows, teamRows, departmentRows, commentRows, taskFileRows, projectFileRows, noteRows, expensesRows, payeesRows, financialAccountsRows, servicesRows, serviceCategoriesRows, quotationTemplatesRows] = await Promise.all([
    db.select({ id: employees.id, code: employees.employeeCode, name: employees.fullName, archivedAt: employees.archivedAt }).from(employees).where(and(eq(employees.companyId, company), isNotNull(employees.archivedAt))),
    db.select({ id: clients.id, code: clients.clientCode, name: clients.name, archivedAt: clients.archivedAt }).from(clients).where(and(eq(clients.companyId, company), isNotNull(clients.archivedAt))).orderBy(desc(clients.archivedAt)),
    db.select({ id: projects.id, code: projects.projectCode, name: projects.name, archivedAt: projects.archivedAt }).from(projects).where(and(eq(projects.companyId, company), isNotNull(projects.archivedAt))).orderBy(desc(projects.archivedAt)),
    db.select({ id: tasks.id, code: tasks.taskCode, name: tasks.title, archivedAt: tasks.archivedAt }).from(tasks).where(and(eq(tasks.companyId, company), isNotNull(tasks.archivedAt))).orderBy(desc(tasks.archivedAt)),
    db.select({ id: teams.id, name: teams.name, archivedAt: teams.archivedAt }).from(teams).where(and(eq(teams.companyId, company), isNotNull(teams.archivedAt))).orderBy(desc(teams.archivedAt)),
    db.select({ id: departments.id, name: departments.name, archivedAt: departments.archivedAt }).from(departments).where(and(eq(departments.companyId, company), isNotNull(departments.archivedAt))).orderBy(desc(departments.archivedAt)),
    db.select({ id: taskComments.id, name: taskComments.body, archivedAt: taskComments.deletedAt }).from(taskComments).where(and(eq(taskComments.companyId, company), isNotNull(taskComments.deletedAt))).orderBy(desc(taskComments.deletedAt)),
    db.select({ id: taskAttachments.id, name: files.originalName, archivedAt: taskAttachments.deletedAt }).from(taskAttachments).innerJoin(files, eq(files.id, taskAttachments.fileId)).where(and(eq(taskAttachments.companyId, company), isNotNull(taskAttachments.deletedAt))).orderBy(desc(taskAttachments.deletedAt)),
    db.select({ id: projectDocuments.id, name: files.originalName, archivedAt: projectDocuments.deletedAt }).from(projectDocuments).innerJoin(files, eq(files.id, projectDocuments.fileId)).where(and(eq(projectDocuments.companyId, company), isNotNull(projectDocuments.deletedAt))).orderBy(desc(projectDocuments.deletedAt)),
    db.select({ id: clientNotes.id, name: clientNotes.note, archivedAt: clientNotes.deletedAt }).from(clientNotes).where(and(eq(clientNotes.companyId, company), isNotNull(clientNotes.deletedAt))).orderBy(desc(clientNotes.deletedAt)),
    db.select({ id: expenses.id, code: expenses.expenseCode, name: expenses.description, archivedAt: expenses.archivedAt }).from(expenses).where(and(eq(expenses.companyId, company), isNotNull(expenses.archivedAt))),
    db.select({ id: payees.id, name: payees.name, archivedAt: payees.archivedAt }).from(payees).where(and(eq(payees.companyId, company), isNotNull(payees.archivedAt))),
    db.select({ id: financialAccounts.id, name: financialAccounts.name, archivedAt: financialAccounts.archivedAt }).from(financialAccounts).where(and(eq(financialAccounts.companyId, company), isNotNull(financialAccounts.archivedAt))),
    db.select({ id: services.id, code: services.serviceCode, name: services.name, archivedAt: services.archivedAt }).from(services).where(and(eq(services.companyId, company), isNotNull(services.archivedAt))),
    db.select({ id: serviceCategories.id, name: serviceCategories.name, archivedAt: serviceCategories.archivedAt }).from(serviceCategories).where(and(eq(serviceCategories.companyId, company), isNotNull(serviceCategories.archivedAt))),
    db.select({ id: quotationTemplates.id, name: quotationTemplates.name, archivedAt: quotationTemplates.archivedAt }).from(quotationTemplates).where(and(eq(quotationTemplates.companyId, company), isNotNull(quotationTemplates.archivedAt))),
  ]);
  const named = (type: RecycleItem["type"], rows: { id: string; name: string; archivedAt: Date | null; code?: string }[]): RecycleItem[] =>
    rows.filter((r): r is typeof r & { archivedAt: Date } => r.archivedAt !== null).map((r) => ({ type, id: r.id, code: r.code ?? null, name: r.name, archivedAt: r.archivedAt }));
  return [
    ...named("expense", expensesRows),
    ...named("payee", payeesRows),
    ...named("financial_account", financialAccountsRows),
    ...named("service", servicesRows),
    ...named("service_category", serviceCategoriesRows),
    ...named("quotation_template", quotationTemplatesRows),
    ...named("employee", employeeRows),
    ...named("client", clientRows),
    ...named("project", projectRows),
    ...named("task", taskRows),
    ...named("team", teamRows),
    ...named("department", departmentRows),
    ...named("task_comment", commentRows),
    ...named("task_document", taskFileRows),
    ...named("project_document", projectFileRows),
    ...named("client_note", noteRows),
  ].sort((a, b) => b.archivedAt.getTime() - a.archivedAt.getTime());
}

export async function restoreRecycleItem(actor: Actor, type: RecycleItem["type"], id: string): Promise<void> {
  requireAdmin(actor);
  // General status editors also accept live records. Only allow archived targets here.
  const editable = { project: projects, financial_account: financialAccounts, payee: payees,
    service_category: serviceCategories, quotation_template: quotationTemplates };
  if (Object.hasOwn(editable, type)) {
    const table = editable[type as keyof typeof editable];
    const [archived] = await db.select({ id: table.id }).from(table)
      .where(and(eq(table.id, id), eq(table.companyId, actor.companyId), isNotNull(table.archivedAt)));
    if (!archived) throw new DomainError("NOT_FOUND", "Archived record not found");
  }
  switch (type) {
    case "expense":
      requirePermission(actor, "finance.expenses.update");
      await withTransaction(async tx => {
        const [row] = await tx.update(expenses).set({ archivedAt: null, updatedAt: new Date(), updatedBy: actor.userId })
          .where(and(eq(expenses.id, id), eq(expenses.companyId, actor.companyId), isNotNull(expenses.archivedAt))).returning();
        if (!row) throw new DomainError("NOT_FOUND", "Archived expense not found");
        await audit.record(tx, { actor, entity: "expense", entityId: id, action: "expense.restored", after: { expenseCode: row.expenseCode } });
      });
      break;
    case "financial_account": await updateFinancialAccount(actor, id, { isActive: true }); break;
    case "payee": await updatePayee(actor, id, { isActive: true }); break;
    case "service": await restoreService(actor, id); break;
    case "service_category": await updateServiceCategory(actor, id, { archived: false }); break;
    case "quotation_template": await updateTemplate(actor, id, { status: "Active" }); break;
    case "employee":
      await withTransaction(async (tx) => {
        const [row] = await tx.update(employees).set({ archivedAt: null }).where(and(eq(employees.id, id), eq(employees.companyId, actor.companyId), isNotNull(employees.archivedAt))).returning();
        if (!row) throw new DomainError("NOT_FOUND", "Archived employee not found");
        await audit.record(tx, { actor, entity: "employee", entityId: id, action: "employee.restored", after: { employmentStatus: row.employmentStatus } });
      });
      break;
    case "client": await unarchiveClient(actor, id); break;
    case "project": await changeProjectStatus(actor, id, "Active"); break;
    case "task": await unarchiveTask(actor, id); break;
    case "team": await restoreTeam(actor, id); break;
    case "department": await restoreDepartment(actor, id); break;
    case "task_comment": {
      await withTransaction(async (tx) => {
        const [row] = await tx.update(taskComments).set({ deletedAt: null }).where(and(eq(taskComments.id, id), eq(taskComments.companyId, actor.companyId), isNotNull(taskComments.deletedAt))).returning();
        if (!row) throw new DomainError("NOT_FOUND", "Deleted comment not found");
        await logTaskActivity(tx, actor, row.taskId, "comment_restored", undefined, { commentId: id });
      });
      break;
    }
    case "task_document": {
      await withTransaction(async (tx) => {
        const [row] = await tx.update(taskAttachments).set({ deletedAt: null }).where(and(eq(taskAttachments.id, id), eq(taskAttachments.companyId, actor.companyId), isNotNull(taskAttachments.deletedAt))).returning();
        if (!row) throw new DomainError("NOT_FOUND", "Deleted document not found");
        await logTaskActivity(tx, actor, row.taskId, "attachment_restored", undefined, { attachmentId: id });
      });
      break;
    }
    case "project_document": {
      await withTransaction(async (tx) => {
        const [row] = await tx.update(projectDocuments).set({ deletedAt: null }).where(and(eq(projectDocuments.id, id), eq(projectDocuments.companyId, actor.companyId), isNotNull(projectDocuments.deletedAt))).returning();
        if (!row) throw new DomainError("NOT_FOUND", "Deleted document not found");
        await audit.record(tx, { actor, entity: "project", entityId: row.projectId, action: "project.document_restored", after: { documentId: id } });
      });
      break;
    }
    case "client_note": {
      await withTransaction(async (tx) => {
        const [row] = await tx.update(clientNotes).set({ deletedAt: null }).where(and(eq(clientNotes.id, id), eq(clientNotes.companyId, actor.companyId), isNotNull(clientNotes.deletedAt))).returning();
        if (!row) throw new DomainError("NOT_FOUND", "Deleted note not found");
        await audit.record(tx, { actor, entity: "client", entityId: row.clientId, action: "client.note_restored", after: { noteId: id } });
      });
      break;
    }
    default: throw new DomainError("VALIDATION", "Unknown recycle bin item");
  }
}
