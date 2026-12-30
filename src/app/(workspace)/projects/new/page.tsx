import { ControlPanel, sheetClass } from "@/components/ui/odoo";
import { requireActor } from "@/lib/auth/require-actor";
import { can } from "@/lib/permissions";
import { listClients } from "@/modules/clients";
import { listEmployees } from "@/modules/employees";
import { listTeamCards } from "@/modules/teams";
import { NewProjectForm } from "./new-project-form";

export const metadata = { title: "New project" };

export default async function NewProjectPage() {
  const actor = await requireActor();
  const allowed = can(actor, "projects.create");
  const [clients, teams] = allowed
    ? await Promise.all([
        can(actor, "clients.read") ? listClients(actor, { pageSize: 100 }) : { rows: [] },
        listTeamCards(actor, "projects.members.manage"),
      ])
    : [{ rows: [] }, []];
  const activeEmployees =
    allowed && can(actor, "employees.read")
      ? (await listEmployees(actor, { pageSize: 100, status: "Active" }).catch(() => ({ rows: [] }))).rows
      : [];
  const owners = activeEmployees.map((e) => ({
    id: e.id,
    name: e.fullName,
    code: e.employeeCode,
    designation: e.designation,
  }));
  const people = owners;
  const canManageMembers = allowed && can(actor, "projects.members.manage");
  const ownerIds = new Set(owners.map((o) => o.id));
  const defaultOwnerId =
    actor.employeeId && (ownerIds.size === 0 || ownerIds.has(actor.employeeId))
      ? actor.employeeId
      : (owners[0]?.id ?? "");

  return (
    <div className="flex flex-col gap-4">
      <ControlPanel crumbs={[{ label: "Projects", href: "/projects" }, { label: "New project" }]} description={<>Add the details, attach reference documents, and optionally assign people or a team.</>} />
      <div data-sheet className={`${sheetClass} max-w-[800px] flex flex-col gap-5`}>
      {allowed ? (
        <NewProjectForm
          clients={clients.rows.map((c) => ({ id: c.id, name: c.name }))}
          teams={teams}
          owners={owners}
          people={people}
          canManageMembers={canManageMembers}
          defaultOwnerId={defaultOwnerId}
          hasActorEmployee={Boolean(actor.employeeId)}
        />
      ) : (
        <div role="alert" className="rounded-lg bg-warning-soft px-5 py-4 font-medium text-warning">
          Only admins can create projects and upload documents. Ask an admin to set this project up.
        </div>
      )}
      </div>
    </div>
  );
}
