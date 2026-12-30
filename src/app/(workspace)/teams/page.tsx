import { FilterPills } from "@/components/ui/filter-pills";
import { ControlPanel } from "@/components/ui/odoo";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { Icon } from "@/components/ui/icons";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { can } from "@/lib/permissions";
import { getOrgChart, listTeamOverview } from "@/modules/teams";
import { LiveSearch } from "@/components/ui/live-search";
import { archiveDepartmentAction, archiveTeamAction, removeMemberAction, updateDepartmentAction } from "./actions";

export const metadata = { title: "Teams" };

const count = (n: number, label: string) => n + " " + label + (n === 1 ? "" : "s");
const removeStyle = "min-h-9! px-3! text-danger! border-danger/30! hover:bg-danger-soft!";
const secondary = buttonClass("secondary", "min-h-9 px-3");
const surface = "min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]";

type Query = { q?: string; team?: string; department?: string; tab?: string; edit?: string; error?: string };

export default async function TeamsPage({ searchParams }: { searchParams: Promise<Query> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const search = sp.q?.trim() ?? "";
  const manage = can(actor, "teams.manage");
  const departmentsView = manage && sp.tab === "departments";
  const [teams, departments] = await Promise.all([
    listTeamOverview(actor, { search }),
    manage ? getOrgChart(actor) : Promise.resolve([]),
  ]);
  const matches = departments.filter(d => d.name.toLowerCase().includes(search.toLowerCase()));
  const selected = teams.find(t => t.id === sp.team) ?? teams[0];
  const department = matches.find(d => d.id === sp.department) ?? matches[0];
  const section = departmentsView ? "Departments" : "Teams";
  const root = departmentsView ? "/teams?tab=departments" : "/teams";
  const link = (id: string) => "/teams?" + new URLSearchParams({
    ...(departmentsView ? { tab: "departments", department: id } : { team: id }),
    ...(search && { q: search }),
  });
  const entries = departmentsView
    ? matches.map(d => ({ id: d.id, name: d.name, caption: count(d.teams.length, "team"), active: d === department }))
    : teams.map(t => ({ id: t.id, name: t.name, caption: t.department + " · " + count(t.members.length, "member"), active: t === selected }));

  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <ControlPanel crumbs={[{ label: "Team" }]}
        description={departmentsView ? count(matches.length, "department") :
          count(teams.length, "team") + " · " + count(new Set(teams.flatMap(t => t.members.map(m => m.employeeId))).size, "member")}
        actions={manage && <>
          <Link href="/teams/departments/new" className={buttonClass(departmentsView || !departments.length ? "primary" : "secondary")}>Create department</Link>
          {departments.length > 0 && <Link href={departmentsView && department ? "/teams/new?department=" + department.id : "/teams/new"} className={buttonClass(departmentsView ? "secondary" : "primary")}>
            <Icon name="plus" size={16} /> Add team
          </Link>}
        </>}
      />
      {sp.error && <Alert tone="error">{sp.error.slice(0, 300)}</Alert>}
      <section aria-label={section} className="grid min-w-0 items-start gap-4 @[760px]:grid-cols-[minmax(260px,28%)_minmax(0,1fr)]">
        <div className={surface}>
          {manage && <div className="border-b border-border p-2">
            <FilterPills label="Team sections" pills={[
              { label: "Teams", href: "/teams", active: !departmentsView },
              { label: "Departments", href: "/teams?tab=departments", active: departmentsView },
            ]} />
          </div>}
          <form key={section} role="search" aria-label="Team search" className="relative flex items-center gap-2 p-3">
            {departmentsView && <input type="hidden" name="tab" value="departments" />}
            <Icon name="search" size={16} className="pointer-events-none absolute left-6 text-muted" />
            <LiveSearch defaultValue={search} placeholder={"Search " + section.toLowerCase()} label={"Search " + section.toLowerCase()} className={inputClass + " pl-10!"} />
            {search && <Link href={root} className="text-xs font-medium text-primary-ink">Clear</Link>}
          </form>
          <nav aria-label={section + " directory"} className="max-h-48 overflow-y-auto px-2 pb-2 @[760px]:max-h-[60vh]">
            {entries.map(item => (
              <Link key={item.id} href={link(item.id)} scroll={false} aria-current={item.active ? "page" : undefined}
                className={"mb-1 flex items-center gap-3 rounded-xl px-3 py-3 last:mb-0 " + (item.active ? "bg-primary-soft text-primary-ink" : "hover:bg-background")}>
                <Icon name={departmentsView ? "apps" : "team"} size={19} className="shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{item.name}</span>
                  <span className="mt-1 block truncate text-xs text-muted">{item.caption}</span>
                </span>
                <Icon name="chevronRight" size={15} className="shrink-0" />
              </Link>
            ))}
          </nav>
        </div>
        {!entries.length ? (
          <div className={surface + " p-8 text-center text-sm text-muted"}>
            {search ? (departmentsView ? "No department matches this search." : "No team matches this search.") :
              departmentsView ? "Create a department to start organizing teams." : manage ? "Add a team to a department to get started." : "You are not on a team yet."}
          </div>
        ) : departmentsView && department ? (
          <article className={surface} key={department.id}>
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
              <div className="min-w-0">
                <h2 className="m-0 break-words text-xl">{department.name}</h2>
                <p className="mt-1 text-sm text-muted">{department.description || count(department.teams.length, "team")}</p>
              </div>
              <div className="flex gap-2">
                {!sp.edit && <Link href={link(department.id) + "&edit=1"} className={secondary}>Edit</Link>}
                {!department.teams.length && <ConfirmForm action={archiveDepartmentAction} label="Remove" triggerClassName={removeStyle}
                  title={`Remove ${department.name}?`} description="This empty department will move to the archive." confirmLabel="Remove department">
                  <input type="hidden" name="id" value={department.id} />
                </ConfirmForm>}
              </div>
            </header>
            {sp.edit === "1" && <form action={updateDepartmentAction} className="grid gap-3 border-b border-border bg-background p-5 text-sm">
              <input type="hidden" name="id" value={department.id} />
              <label>Department name<input name="name" required maxLength={80} defaultValue={department.name} className={inputClass} /></label>
              <label>Description<textarea name="description" defaultValue={department.description ?? ""} className={inputClass} /></label>
              <div className="flex gap-2">
                <button className={buttonClass()}>Save changes</button>
                <Link className={secondary} href={link(department.id)}>Cancel</Link>
              </div>
            </form>}
            {department.teams.map(t => <Link key={t.id} href={"/teams?team=" + t.id} className="flex items-center gap-3 border-b border-border p-5 text-sm hover:bg-background">
              <Icon name="team" size={18} /><span className="min-w-0 flex-1 break-words font-medium">{t.name}</span>
              <span className="text-xs text-muted">{count(t.memberCount, "member")}</span><Icon name="chevronRight" size={15} />
            </Link>)}
            <p className="p-5 text-sm text-muted">{department.teams.length ? "Only empty departments can be removed." : "No teams yet. Use Add team to create one here."}</p>
          </article>
        ) : selected && (
          <article className={surface + " @container/roster"} key={selected.id}>
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-5">
              <div className="flex min-w-0 items-center gap-3">
                <span className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary"><Icon name="team" size={22} /></span>
                <div className="min-w-0 break-words">
                  <h2 className="m-0 text-xl">{selected.name}</h2>
                  <p className="mt-1 text-sm text-muted">{selected.department} · {count(selected.members.length, "member")}</p>
                </div>
              </div>
              {manage && <div className="flex flex-wrap gap-2">
                <Link href={`/teams/${selected.id}`} aria-label="Edit team and members" className={secondary}>Edit team</Link>
                <ConfirmForm action={archiveTeamAction} label="Remove team" triggerClassName={removeStyle} title={`Remove ${selected.name}?`}
                  description="Move this team to the archive. Members lose access granted only through this team. Employee profiles and work history are kept." confirmLabel="Remove team">
                  <input type="hidden" name="id" value={selected.id} />
                </ConfirmForm>
              </div>}
            </header>
            {selected.members.length === 0 ? <p className="p-6 text-sm text-muted">No members yet.{manage && " Use Edit team to add members."}</p> :
              <table className="w-full table-fixed text-left text-sm">
                <caption className="sr-only">Members of {selected.name}</caption>
                <thead><tr className="text-xs">
                  <th scope="col" className="px-4 py-3">Member</th>
                  <th scope="col" className="w-20 text-center @[480px]/roster:w-28">Tasks</th>
                  {manage && <th scope="col" className="w-24 text-center">Action</th>}
                </tr></thead>
                <tbody>{selected.members.map(m => <tr key={m.employeeId} className="border-t border-border">
                  <td className="p-4">
                    <div className="flex items-center gap-3">
                      <span aria-hidden="true" className="hidden size-9 shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold text-primary-ink @[480px]/roster:inline-flex">{m.name.slice(0,1).toUpperCase()}</span>
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        {can(actor,"employees.read") ? <Link className="font-semibold hover:underline" href={"/employees/" + m.employeeId}>{m.name}</Link> : <strong>{m.name}</strong>}
                        <p className="mt-1 text-xs text-muted">{m.role === "lead" ? "Team lead" : m.designation || "Member"}</p>
                      </div>
                    </div>
                  </td>
                  <td className="text-center tabular-nums">{m.tasks === null ? "—" : <>{m.open} open<span className="block text-xs text-muted">{m.tasks} total</span></>}</td>
                  {manage && <td className="text-center">
                    <ConfirmForm action={removeMemberAction} label="Remove" triggerClassName="min-h-9! border-0! px-2! text-xs text-danger! shadow-none! hover:bg-danger-soft!"
                      title={`Remove ${m.name} from ${selected.name}?`}
                      description="This removes only the membership and access granted through it. The employee profile stays active." confirmLabel="Remove member">
                      <input type="hidden" name="id" value={selected.id} />
                      <input type="hidden" name="employeeId" value={m.employeeId} />
                      <input type="hidden" name="overview" value="1" />
                    </ConfirmForm>
                  </td>}
                </tr>)}</tbody>
              </table>}
          </article>
        )}
      </section>
    </div>
  );
}
