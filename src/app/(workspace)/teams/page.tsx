import { ControlPanel } from "@/components/ui/odoo";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { Icon } from "@/components/ui/icons";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { can } from "@/lib/permissions";
import { getOrgChart, listEmptyDepartments, listTeamOverview } from "@/modules/teams";
import { LiveSearch } from "@/components/ui/live-search";
import { archiveDepartmentAction, updateDepartmentAction } from "./actions";

export const metadata = { title: "Teams" };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default async function TeamsPage({ searchParams }: { searchParams: Promise<{ q?: string; team?: string; error?: string }> }) {
  const actor = await requireActor();
  const { q = "", team: selectedTeamId = "", error } = await searchParams;
  const search = q.trim();
  const manage = can(actor, "teams.manage");
  const [allTeams, emptyDepartments, orgDepartments] = await Promise.all([
    listTeamOverview(actor, { search }),
    listEmptyDepartments(actor, { search }),
    manage ? getOrgChart(actor) : Promise.resolve([]),
  ]);
  const selectedTeam = selectedTeamId ? allTeams.find((t) => t.id === selectedTeamId) : undefined;
  const teams = selectedTeam ? [selectedTeam] : allTeams;

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        search={
          <form role="search" aria-label="Team search" className="flex flex-wrap items-center gap-2">
            <LiveSearch defaultValue={search} placeholder="Search teams by name" label="Search teams" className={`${inputClass} max-w-sm flex-1`} />
            <button type="submit" className="sr-only">Search</button>
            {search || selectedTeam ? <Link href="/teams" className="text-[13px] font-medium text-primary-ink hover:text-primary-hover">Clear</Link> : null}
          </form>
        }
        crumbs={[{ label: "Team" }]}
        description={<>Open a team to see who is on it and how many tasks each person has.</>}
        actions={
          <>
            {manage ? (
          <div className="ml-auto flex flex-wrap gap-2">
            <Link href="/teams/departments/new" className={buttonClass("secondary")}>
              Create department
            </Link>
            <Link href="/teams/new" className={buttonClass("primary", "gap-2")}>
              <Icon name="plus" size={18} strokeWidth={2.2} />
              Add team
            </Link>
          </div>
        ) : null}
          </>
        }
      />

      {error ? <Alert tone="error">{error.slice(0, 300)}</Alert> : null}

      {selectedTeam ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm">
          <span>
            Showing workload for <strong className="font-semibold text-foreground">{selectedTeam.name}</strong>
          </span>
          <Link href="/teams" className="font-medium text-primary-ink hover:text-primary-hover">
            Show all teams
          </Link>
        </div>
      ) : null}

      <section aria-label="Teams">
        {teams.length === 0 && (selectedTeam || emptyDepartments.length === 0) ? (
          <p className="rounded-2xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">
            {search
              ? `No team matches “${search}”.`
              : manage
                ? "No teams yet. Create a department, then use Add team."
                : "You are not on a team yet. Your admin can add you to one."}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {!selectedTeam &&
              emptyDepartments.map((d) => (
                <li key={d.id} className="overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)] transition-shadow hover:shadow-[var(--elev-2)]">
                  <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-[18px]">
                    <span className="min-w-0">
                      <span className="block font-semibold text-foreground">{d.name}</span>
                      <span className="mt-0.5 block text-xs text-muted">Department with no team yet</span>
                    </span>
                    {manage ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={`/teams/new?department=${d.id}`} className={buttonClass("secondary", "min-h-8 px-3 py-1")}>
                          Add team
                        </Link>
                        <ConfirmForm
                          action={archiveDepartmentAction}
                          label="Archive department"
                          title={`Archive ${d.name}?`}
                          description="This empty department will be hidden from active lists."
                          confirmLabel="Archive department"
                        >
                          <input type="hidden" name="id" value={d.id} />
                        </ConfirmForm>
                      </div>
                    ) : null}
                  </div>
                </li>
              ))}
            {teams.map((t) => (
              <li key={t.id} className="overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)] transition-shadow hover:shadow-[var(--elev-2)]">
                <details open={search || selectedTeam?.id === t.id ? true : undefined} className="group">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-[18px]">
                    <span className="min-w-0">
                      <span className="block font-semibold text-foreground">{t.name}</span>
                      <span className="mt-0.5 block text-xs text-muted">{t.department}</span>
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="text-sm text-body">{plural(t.members.length, "member", "members")}</span>
                      <Icon name="chevronDown" size={18} strokeWidth={2.2} className="text-body transition-transform group-open:rotate-180" />
                    </span>
                  </summary>
                  <div className="border-t border-border bg-background px-6 py-4">
                    {t.members.length === 0 ? (
                      <p className="m-0 text-sm text-muted">Nobody is on this team yet.</p>
                    ) : (
                      <table className="w-full border-collapse text-sm">
                        <caption className="sr-only">Members of {t.name}</caption>
                        <thead>
                          <tr className="text-left text-xs text-muted">
                            <th scope="col" className="py-2 pr-3 font-medium">Name</th>
                            <th scope="col" className="px-3 py-2 font-medium">Role</th>
                            <th scope="col" className="py-2 pl-3 text-right font-medium">Tasks</th>
                          </tr>
                        </thead>
                        <tbody>
                          {t.members.map((m) => (
                            <tr key={m.employeeId} className="border-t border-border">
                              <td className="py-2.5 pr-3 font-medium text-foreground">{m.name}</td>
                              <td className="px-3 py-2.5 text-body">{m.role === "lead" ? "Team lead" : (m.designation ?? "Member")}</td>
                              <td className="py-2.5 pl-3 text-right tabular-nums text-body">
                                {m.tasks === null ? "—" : `${m.tasks}${m.open !== null && m.tasks > 0 ? ` (${m.open} open)` : ""}`}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                    {manage ? (
                      <p className="mb-0 mt-3 text-sm">
                        <Link href={`/teams/${t.id}`} className="font-medium text-primary-ink hover:text-primary-hover">
                          Edit team and members
                        </Link>
                      </p>
                    ) : null}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      {manage && orgDepartments.length > 0 ? (
        <details className="overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-6 py-4 text-sm font-semibold text-foreground">
            <span>Manage departments ({orgDepartments.length})</span>
            <Icon name="chevronDown" size={18} className="text-muted" />
          </summary>
          <ul className="m-0 divide-y divide-border border-t border-border p-0">
            {orgDepartments.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3">
                <form action={updateDepartmentAction} className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={d.id} />
                  <label htmlFor={`dept-${d.id}`} className="sr-only">Department name</label>
                  <input id={`dept-${d.id}`} name="name" required maxLength={80} defaultValue={d.name} className={`${inputClass} min-w-[12rem] max-w-xs`} />
                  <button type="submit" className={buttonClass("secondary", "min-h-9 px-3 text-xs")}>
                    Rename
                  </button>
                  <span className="text-xs text-muted">{plural(d.teams.length, "team", "teams")}</span>
                </form>
                {d.teams.length === 0 ? (
                  <ConfirmForm
                    action={archiveDepartmentAction}
                    label="Archive department"
                    title={`Archive ${d.name}?`}
                    description="This empty department will be hidden from active lists."
                    confirmLabel="Archive department"
                  >
                    <input type="hidden" name="id" value={d.id} />
                  </ConfirmForm>
                ) : (
                  <span className="text-xs text-muted">Archive teams first</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
