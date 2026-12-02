import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { ControlPanel, sheetClass } from "@/components/ui/odoo";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { getTeam } from "@/modules/teams";
import { archiveTeamAction, updateTeamAction } from "../../actions";

export const metadata = { title: "Edit team" };

export default async function EditTeamPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  let team;
  try {
    team = await getTeam(actor, id);
  } catch (e) {
    if (e instanceof DomainError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  return (
    <div className="flex flex-col gap-4">
      <ControlPanel crumbs={[{ label: team.name, href: `/teams/${id}` }, { label: "Edit team" }]} />
      <div data-sheet className={`${sheetClass} max-w-[520px] flex flex-col gap-5`}>
      {can(actor, "teams.manage") && !team.archived ? (
        <div className="flex flex-col gap-5">
          <form action={updateTeamAction} className="flex flex-col gap-4">
            <input type="hidden" name="id" value={id} />
            <div className="flex flex-col gap-1">
              <label htmlFor="team-name" className="text-sm font-medium">Team name</label>
              <input id="team-name" name="name" required maxLength={80} defaultValue={team.name} className={inputClass} />
            </div>
            <div>
              <button type="submit" className={buttonClass("primary")}>Save</button>
            </div>
          </form>
          <div className="border-t border-border pt-4">
            <p className="mb-2 mt-0 text-sm text-muted">Archiving removes this team from active assignment lists while keeping existing project and task history.</p>
            <ConfirmForm
              action={archiveTeamAction}
              label="Archive team"
              title={`Archive ${team.name}?`}
              description="The team will be archived and hidden from active lists. Existing projects, tasks, and member history remain intact."
              confirmLabel="Archive team"
            >
              <input type="hidden" name="id" value={id} />
            </ConfirmForm>
          </div>
        </div>
      ) : (
        <Alert tone="error">You cannot edit this team.</Alert>
      )}
      </div>
    </div>
  );
}
