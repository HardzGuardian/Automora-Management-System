import { notFound } from "next/navigation";
import { z } from "zod";
import { ControlPanel, sheetClass } from "@/components/ui/odoo";
import { SectionCard } from "@/components/ui/section-card";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { listEmployees } from "@/modules/employees";
import { getProject, listMembers } from "@/modules/projects";
import { EditProjectForm } from "./edit-project-form";
import { ProjectOwnersForm } from "./owners-form";

export const metadata = { title: "Edit project" };

export default async function EditProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  let project;
  try {
    project = await getProject(actor, id);
  } catch (e) {
    if (e instanceof DomainError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  const canEdit = can(actor, "projects.update") && !project.archived;
  const canTransfer = can(actor, "projects.members.manage") && !project.archived;
  const [members, people] = await Promise.all([
    listMembers(actor, id),
    canTransfer && can(actor, "employees.read") ? listEmployees(actor, { pageSize: 100, status: "Active" }).then((r) => r.rows).catch(() => []) : Promise.resolve([]),
  ]);
  const owners = members.filter((m) => m.membershipRole === "owner");
  const ownerPeople = people.map((e) => ({ id: e.id, name: e.fullName, designation: e.designation, code: e.employeeCode }));
  const ownerPersonIds = new Set(ownerPeople.map((p) => p.id));
  for (const o of owners) {
    if (!ownerPersonIds.has(o.employeeId)) {
      ownerPeople.unshift({ id: o.employeeId, name: o.fullName, designation: null, code: o.employeeCode });
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <ControlPanel crumbs={[{ label: project.projectCode, href: `/projects/${id}` }, { label: "Edit project" }]} />
      <div data-sheet className={`${sheetClass} max-w-[800px] flex flex-col gap-5`}>
      {canEdit ? (
        <EditProjectForm
          id={id}
          name={project.name}
          description={project.description}
          startDate={project.startDate}
          dueDate={project.dueDate}
          budgetAmount={project.budgetAmount}
          currency={project.currency}
          canSeeBudget={project.budgetAmount !== null || can(actor, "projects.update")}
        />
      ) : (
        <p role="alert" className="rounded-lg bg-warning-soft px-5 py-4 font-medium text-warning">You cannot edit this project.</p>
      )}

      {canTransfer ? (
        <SectionCard title="Project owners">
          <p className="m-0 text-sm text-body">
            Current {owners.length === 1 ? "owner" : "owners"}: <strong>{owners.map((o) => o.fullName).join(", ") || "—"}</strong>. Removed owners stay on the project as members.
          </p>
          {ownerPeople.length > 0 ? (
            <ProjectOwnersForm projectId={id} people={ownerPeople} initialOwnerIds={owners.map((o) => o.employeeId)} />
          ) : (
            <p className="m-0 text-sm text-muted">No active employees available.</p>
          )}
        </SectionCard>
      ) : null}
      </div>
    </div>
  );
}
