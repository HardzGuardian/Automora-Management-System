import { ControlPanel } from "@/components/ui/odoo";
import Link from "next/link";
import { AutoForm } from "@/components/ui/auto-form";
import { FilterPills } from "@/components/ui/filter-pills";
import { Icon } from "@/components/ui/icons";
import { Pager } from "@/components/ui/pager";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { parsePage } from "@/lib/pagination";
import { can } from "@/lib/permissions";
import { listEmployees } from "@/modules/employees";
import { employeeTeamsAndWork } from "@/modules/teams";
import { LiveSearch } from "@/components/ui/live-search";

export const metadata = { title: "Employees" };

const PAGE_SIZE = 20;
const STATUSES = ["Active", "Inactive", "Suspended"] as const;

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="m-0 mt-0.5 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}

export default async function EmployeesPage({ searchParams }: { searchParams: Promise<{ q?: string; page?: string; status?: string; department?: string; sort?: string; dir?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "employees.read")) {
    return <p className="rounded-lg border border-border bg-surface p-5 text-muted">You do not have access to the employee directory.</p>;
  }
  const sp = await searchParams;
  const page = parsePage(sp.page);
  const status = STATUSES.find((s) => s === sp.status);
  const department = sp.department?.trim().slice(0, 100) || undefined;
  const sort = (["name", "code", "joined"] as const).find((s) => s === sp.sort) ?? "name";
  const dir = sp.dir === "desc" ? "desc" : "asc";
  const [{ rows, total }, ...counts] = await Promise.all([
    listEmployees(actor, { page, pageSize: PAGE_SIZE, search: sp.q, status, department, sort, dir }),
    listEmployees(actor, { pageSize: 1, search: sp.q, department }),
    ...STATUSES.map((s) => listEmployees(actor, { pageSize: 1, search: sp.q, status: s, department })),
  ]);
  const work = await employeeTeamsAndWork(actor, rows.map((e) => e.id));
  const canEdit = can(actor, "employees.update");
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (patch: { status?: string; page?: number }) => {
    const qs = new URLSearchParams();
    if (sp.q) qs.set("q", sp.q);
    const st = "status" in patch ? patch.status : status;
    if (st) qs.set("status", st);
    if (department) qs.set("department", department);
    if (sort !== "name") qs.set("sort", sort);
    if (dir === "desc") qs.set("dir", dir);
    if (patch.page && patch.page > 1) qs.set("page", String(patch.page));
    const s = qs.toString();
    return s ? `/employees?${s}` : "/employees";
  };

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        search={
          <form role="search" aria-label="Employee search" className="relative w-full">
            {status ? <input type="hidden" name="status" value={status} /> : null}
            {department ? <input type="hidden" name="department" value={department} /> : null}
            {sort !== "name" ? <input type="hidden" name="sort" value={sort} /> : null}
            {dir === "desc" ? <input type="hidden" name="dir" value={dir} /> : null}
            <label htmlFor="emp-q" className="sr-only">Search employees</label>
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-[11px] text-muted" />
            <LiveSearch id="emp-q" defaultValue={sp.q} placeholder="Search name, email or code" className="h-10 w-full rounded-lg border border-field bg-surface pl-10 pr-3 text-foreground placeholder:text-muted" />
          </form>
        }
        crumbs={[{ label: "Employees" }]}
        description={<>Everyone in the company, the teams they are on and the work they hold. Open a person to see their details.</>}
        actions={
          <>
            {can(actor, "employees.create") ? (
          <Link href="/employees/new" className={buttonClass("primary", "gap-2")}>
            <Icon name="plus" size={18} strokeWidth={2.2} />
            Add employee
          </Link>
        ) : null}
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <AutoForm debounceInputs label="Department and sort" className="flex flex-wrap items-center gap-2">
          {sp.q ? <input type="hidden" name="q" value={sp.q} /> : null}
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <label htmlFor="emp-dept" className="sr-only">Department</label>
          <input id="emp-dept" name="department" defaultValue={department ?? ""} placeholder="Department" className="h-10 w-40 rounded-lg border border-field bg-surface px-3 text-foreground placeholder:text-muted" />
          <label htmlFor="emp-sort" className="sr-only">Sort by</label>
          <select id="emp-sort" name="sort" defaultValue={sort} className="h-10 rounded-lg border border-field bg-surface px-2.5 text-foreground">
            <option value="name">Name</option>
            <option value="code">Employee code</option>
            <option value="joined">Joining date</option>
          </select>
          <select name="dir" aria-label="Sort direction" defaultValue={dir} className="h-10 rounded-lg border border-field bg-surface px-2.5 text-foreground">
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
          <button type="submit" className="sr-only">Apply</button>
        </AutoForm>
        <FilterPills
          label="Filter by status"
          pills={[
            { label: "All", href: link({ status: undefined }), count: counts[0].total, active: !status },
            ...STATUSES.map((s, i) => ({ label: s, href: link({ status: s }), count: counts[i + 1].total, active: status === s })),
          ]}
        />
      </div>

      <section aria-label="Employees">
        {rows.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">{sp.q || status ? "No employees match." : "No employees yet."}</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {rows.map((e) => {
              const w = work.get(e.id) ?? { teams: [], openTasks: 0, totalTasks: 0 };
              const teamLine = w.teams.length === 0 ? "No team yet" : w.teams.map((t) => t.team + (t.role === "lead" ? " (lead)" : "")).join(", ");
              return (
                <li key={e.id} className="flex items-start gap-2 pr-4 overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)] transition-shadow hover:shadow-[var(--elev-2)]">
                  <div className="relative min-w-0 flex-1">
                    <div className="relative grid grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_auto_auto_auto] items-start gap-x-4 gap-y-1 py-[18px] pl-6 max-md:grid-cols-[minmax(0,1fr)_auto_auto] pr-12 hover:bg-primary-soft">
                      <span className="min-w-0">
                        <span className="block font-semibold text-foreground"><Link href={`/employees/${e.id}`} className="after:absolute after:inset-0 hover:underline">{e.fullName}</Link></span>
                        <span className="mt-0.5 block truncate text-xs text-muted">{e.workEmail}</span>
                      </span>
                      <span className="min-w-0 text-body max-md:hidden">{e.employmentType === "Internship" ? "Internship" : e.designation ?? "—"}</span>
                      <span className={w.teams.length === 0 ? "min-w-0 text-muted max-md:hidden" : "min-w-0 text-body max-md:hidden"}>{teamLine}</span>
                      <span className="whitespace-nowrap text-xs tabular-nums text-muted max-md:hidden">{w.openTasks} open</span>
                      <StatusBadge status={e.employmentStatus} />
                    </div>
                    <details className="group">
                    <summary className="absolute right-0 top-3 flex size-11 cursor-pointer list-none items-center justify-center rounded-lg hover:bg-primary-soft">
                      <span className="sr-only">Toggle preview for {e.fullName}</span>
                      <Icon name="chevronDown" size={18} strokeWidth={2.2} className="mt-0.5 relative z-10 text-body transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="mb-4 ml-6 rounded-lg border border-border bg-background px-5 py-4">
                      <dl className="m-0 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                        <Fact label="Employee code">{e.employeeCode}</Fact>
                        <Fact label="Designation">{e.designation ?? "—"}</Fact>
                        <Fact label="Employment type">{e.employmentType}</Fact>
                        <Fact label="Phone">{e.phone ?? "—"}</Fact>
                        <Fact label="Joined">{e.joiningDate ?? "—"}</Fact>
                        <Fact label="Sign-in">{e.hasAccount ? "Has an account" : "Not invited yet"}</Fact>
                        <Fact label="Tasks">{w.totalTasks === 0 ? "None" : `${w.totalTasks} (${w.openTasks} open)`}</Fact>
                        <div className="sm:col-span-2">
                          <Fact label="Teams">
                            {w.teams.length === 0 ? (
                              <span className="text-muted">Not on a team. Add them from the Team tab.</span>
                            ) : (
                              <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
                                {w.teams.map((t) => (
                                  <li key={t.teamId} className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary-ink">
                                    {t.team} · {t.department}
                                    {t.role === "lead" ? " · Lead" : ""}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </Fact>
                        </div>
                      </dl>
                      <p className="mb-0 mt-4 text-sm">
                        <Link href={`/employees/${e.id}`} className="font-medium text-primary-ink hover:text-primary-hover">
                          Open full profile
                        </Link>
                      </p>
                    </div>
                    </details>
                  </div>
                  {canEdit ? (
                    <Link href={`/employees/${e.id}/edit`} aria-label={`Edit ${e.fullName}`} className={buttonClass("secondary", "mt-3 min-h-9 px-3 text-xs")}>
                      Edit
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <Pager page={page} pages={pages} prevHref={page > 1 ? link({ page: page - 1 }) : undefined} nextHref={page < pages ? link({ page: page + 1 }) : undefined} />
    </div>
  );
}
