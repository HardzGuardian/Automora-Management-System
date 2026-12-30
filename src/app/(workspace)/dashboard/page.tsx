import { addDays } from "@/lib/dates";
import { ControlPanel } from "@/components/ui/odoo";
import { HeroStat, StripStat } from "@/components/dashboard/hero-stat";
import { getSession } from "@/lib/auth/session";
import Link from "next/link";
import { BarChartCard } from "@/components/charts/bar-chart-card";
import { ActivityFeed } from "@/components/dashboard/activity-feed";
import { RangeFilter } from "@/components/dashboard/range-filter";
import { Icon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { ErrorState } from "@/components/ui/states";
import { linkClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { listClients } from "@/modules/clients";
import { listEmployees } from "@/modules/employees";
import { projectOptions } from "@/modules/projects";
import { hasVisibleTeam } from "@/modules/teams";
import { getDashboard, RANGE_PRESETS, type RangePreset } from "@/modules/reports";

export const metadata = { title: "Dashboard" };

const SUBTITLE = {
  company: "Open work across all projects.",
  operational: "Open work across the projects you manage.",
  personal: "Your open work across all projects.",
} as const;

function Card({ title, action, children }: { title: string; action?: { href: string; label: string }; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]">
      <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
        <h2 className="m-0 text-[15px] font-semibold text-foreground">{title}</h2>
        {action ? (
          <Link href={action.href} className="text-[13px] font-medium text-primary-ink hover:text-primary-hover">
            {action.label}
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

type Step = { title: string; text: string; href: string; done: boolean };

/** First-run help for whoever sets the company up: what to do first, until each is done. */
async function setupSteps(actor: Awaited<ReturnType<typeof requireActor>>): Promise<Step[]> {
  if (!can(actor, "projects.create")) return [];
  const [people, teams, clients, projects] = await Promise.all([
    can(actor, "employees.read") ? listEmployees(actor, { pageSize: 1 }).then((r) => r.total).catch(() => 0) : Promise.resolve(2),
    hasVisibleTeam(actor).catch(() => false),
    can(actor, "clients.read") ? listClients(actor, { page: 1, pageSize: 1 }).then((r) => r.total).catch(() => 0) : Promise.resolve(1),
    projectOptions(actor, 1).then((r) => r.length).catch(() => 0),
  ]);
  return [
    { title: "Add your people", text: "Create each employee, then send them an invitation.", href: "/employees/new", done: people > 1 },
    { title: "Create a team", text: "A department and a team, with the people who work together.", href: "/teams", done: teams },
    { title: "Add a client", text: "The company you build projects for.", href: "/clients/new", done: clients > 0 },
    { title: "Create a project", text: "Details, reference files and the team that will do the work.", href: "/projects/new", done: projects > 0 },
  ];
}

const STATUS_COLOR: Record<string, string> = { Pending: "#8a97a0", "In Progress": "#2563a8", "In Review": "#b7791f", Completed: "#167c50" };
const PRIORITY_COLOR: Record<string, string> = { High: "#c0392b", Medium: "#b7791f", Low: "#2563a8" };

type Money = { currency: string; amount: string };

function MoneyLines({ rows }: { rows: Money[] }) {
  if (rows.length === 0) return <span className="text-muted">—</span>;
  return (
    <>
      {rows.map((r) => (
        <span key={r.currency} className="block">
          {r.currency} {r.amount}
        </span>
      ))}
    </>
  );
}

function FinStat({ label, basis, rows }: { label: string; basis: string; rows: Money[] }) {
  return (
    <div className="flex flex-col gap-1 px-5 py-4">
      <p className="m-0 text-[13px] text-muted">{label}</p>
      <p className="m-0 text-xl font-semibold tabular-nums text-foreground">
        <MoneyLines rows={rows} />
      </p>
      <p className="m-0 text-xs text-muted">{basis}</p>
    </div>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ preset?: string; from?: string; to?: string }> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const preset: RangePreset = (RANGE_PRESETS as readonly string[]).includes(sp.preset ?? "") ? (sp.preset as RangePreset) : "month";

  const setup = setupSteps(actor);
  let dash;
  let rangeError: string | undefined;
  try {
    try {
      dash = await getDashboard(actor, { preset, from: sp.from, to: sp.to });
    } catch (e) {
      if (e instanceof DomainError && e.code === "VALIDATION") {
        rangeError = e.message;
        dash = await getDashboard(actor, { preset: "month" });
      } else throw e;
    }
  } catch (e) {
    if (e instanceof DomainError && e.code === "FORBIDDEN") {
      return <ErrorState title="No dashboard available" message="Your role does not include a dashboard. Ask an administrator for access." />;
    }
    throw e;
  }
  const steps = await setup;
  const session = await getSession();
  const first = (session?.user.name ?? "").trim().split(" ")[0];
  const hour = Number(new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: actor.timezone }).format(new Date()));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const c = dash.counts;
  const personal = dash.audience === "personal";
  const tasksHref = personal ? "/tasks?show=mine" : "/tasks";
  const drill = (filter: string) => tasksHref + (personal ? "&" : "?") + filter;
  const overdueHref = "/tasks?show=overdue";

  // Design: one "Due soon" table, overdue work first, then what is coming up.
  const dueSoon = [...dash.overdue.map((t) => ({ ...t, late: true })), ...dash.upcoming.map((t) => ({ ...t, late: false }))].slice(0, 5);

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        crumbs={[{ label: "Dashboard" }]}
        description={
          <>
            {greeting}
            {first ? `, ${first}` : ""}. {SUBTITLE[dash.audience]} {dash.range.preset === "custom" ? `${dash.range.from} – ${dash.range.to}` : ""}
          </>
        }
        aside={<RangeFilter preset={dash.range.preset} from={dash.range.from} to={dash.range.to} error={rangeError} />}
      />

      {steps.length > 0 && steps.some((x) => !x.done) ? (
        <section aria-label="Get started" className="rounded-lg border border-border bg-surface">
          <div className="border-b border-border px-5 py-4">
            <h2 className="m-0 text-base font-semibold text-foreground">Get started</h2>
          </div>
          <ol className="m-0 grid list-none gap-0 p-0 md:grid-cols-2 lg:grid-cols-4">
            {steps.map((x, i) => (
              <li key={x.title} className="flex flex-col gap-1.5 border-t border-border px-5 py-4 first:border-t-0 md:border-r md:border-t-0 md:last:border-r-0">
                <span className="flex items-center gap-2 font-semibold text-foreground">
                  <span aria-hidden="true" className={x.done ? "inline-flex size-6 items-center justify-center rounded-full bg-primary text-white" : "inline-flex size-6 items-center justify-center rounded-full border border-field text-xs text-muted"}>
                    {x.done ? <Icon name="check" size={14} strokeWidth={3} /> : i + 1}
                  </span>
                  {x.title}
                  <span className="sr-only">{x.done ? " (done)" : " (to do)"}</span>
                </span>
                <span className="text-xs text-muted">{x.text}</span>
                {x.done ? null : (
                  <Link href={x.href} className="mt-1 text-[13px] font-medium text-primary-ink hover:text-primary-hover">
                    Start
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section aria-label="Key numbers" className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <HeroStat
            label="Overdue"
            value={c.overdueTasks}
            icon="overdue"
            tone="danger"
            href={overdueHref}
            hint={c.overdueTasks > 0 ? "Past their due date." : "All caught up."}
          />
          <HeroStat label="Due in next 7 days" value={c.dueNext7Days} icon="pending" tone="warning" href={drill(`focus=open&from=${dash.range.today}&to=${addDays(dash.range.today, 7)}`)} hint="Coming up this week." />
          <HeroStat label="Open tasks" value={c.openTasks} icon="tasks" tone="info" href={drill("focus=open")} hint={`${c.inProgressTasks} in progress right now.`} />
        </div>
        <div className="flex flex-wrap divide-x divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)] max-md:divide-x-0 max-md:divide-y">
          <StripStat label="In progress" value={c.inProgressTasks} href={drill("focus=progress")} />
          <StripStat label="Completed" value={c.completedTasks} note="period total" href={drill(`focus=completed&start=${dash.range.from}&end=${dash.range.to}`)} />
          <StripStat label="Active projects" value={c.activeProjects} href="/projects?status=Active" />
          {c.activeEmployees !== null ? <StripStat label="Active employees" value={c.activeEmployees} href="/employees?status=Active" /> : null}
          {c.activeClients !== null ? <StripStat label="Active clients" value={c.activeClients} href="/clients?status=Active" /> : null}
        </div>
      </section>

      <div className="flex flex-wrap items-start gap-6">
        <div className="min-w-0 flex-[2_1_520px]">
          <Card title="Due soon" action={{ href: tasksHref, label: "All tasks" }}>
            {dueSoon.length === 0 ? (
              <p className="px-5 py-8 text-sm text-muted">Nothing is due or overdue. Nice work.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-collapse text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th scope="col" className="px-5 py-2.5 font-medium">Task</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Project</th>
                      <th scope="col" className="px-3 py-2.5 font-medium">Due</th>
                      <th scope="col" className="py-2.5 pl-3 pr-5 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dueSoon.map((t) => (
                      <tr key={t.id} className="border-t border-border">
                        <td className="px-5 py-3">
                          <Link href={t.href} className="font-medium text-foreground hover:text-primary-ink">
                            {t.title}
                          </Link>
                          <div className="text-xs text-muted">{t.taskCode}</div>
                        </td>
                        <td className="px-3 py-3 text-body">{t.projectName ?? "—"}</td>
                        <td className={t.late ? "px-3 py-3 tabular-nums text-danger" : "px-3 py-3 tabular-nums text-body"}><span className="whitespace-nowrap">{new Date(t.dueDate+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",timeZone:"UTC"})}</span></td>
                        <td className="py-3 pl-3 pr-5">
                          <StatusBadge status={t.status} overdue={t.late} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>

        <div className="min-w-0 flex-[1_1_320px]">
          <Card title="Active projects" action={{ href: "/projects", label: "All projects" }}>
            {dash.activeProjectList.length === 0 ? (
              <p className="px-5 py-8 text-sm text-muted">
                No active projects yet. <Link href="/projects" className={linkClass}>Open Projects</Link>
              </p>
            ) : (
              <ul className="px-5 pb-2 pt-1">
                {dash.activeProjectList.map((p) => (
                  <li key={p.id} className="border-t border-border py-3 first:border-t-0">
                    <div className="flex justify-between gap-3">
                      <Link href={p.href} className="font-medium text-foreground hover:text-primary-ink">
                        {p.name}
                      </Link>
                      <span className="tabular-nums text-muted">{p.percent}%</span>
                    </div>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-sm bg-primary-soft" role="progressbar" aria-label={`${p.name} progress`} aria-valuenow={p.percent} aria-valuemin={0} aria-valuemax={100}>
                      <div className="h-1.5 bg-primary" style={{ width: `${p.percent}%` }} />
                    </div>
                    <div className="mt-1.5 text-xs text-muted">
                      {p.openTasks} {p.openTasks === 1 ? "task" : "tasks"} open{p.dueDate ? ` · due ${p.dueDate}` : ""}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {dash.finance ? (
        <section aria-label="Finance snapshot" className="overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h2 className="m-0 text-[15px] font-semibold text-foreground">Finance snapshot</h2>
            <Link href="/finance" className="text-[13px] font-medium text-primary-ink hover:text-primary-hover">
              Open finance
            </Link>
          </div>
          <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
            <FinStat label="Invoiced" basis={dash.finance.labels.invoiceTotals} rows={dash.finance.periodTotals.invoicesByIssueDate} />
            <FinStat label="Received" basis={dash.finance.labels.confirmedReceipts} rows={dash.finance.periodTotals.confirmedReceiptsByPaymentDate} />
            <FinStat label="Expenses" basis={dash.finance.labels.expenses} rows={dash.finance.periodTotals.expensesByExpenseDate} />
            <FinStat label="Outstanding receivables" basis={dash.finance.labels.outstandingReceivables} rows={dash.finance.pointInTime.outstandingReceivables} />
          </div>
          {dash.finance.periodTotals.cashMovementByPaymentDate.length > 0 ? (
            <p className="m-0 border-t border-border bg-background px-5 py-2.5 text-[13px] text-muted">
              Net cash movement ({dash.finance.labels.cashMovement}):{" "}
              {dash.finance.periodTotals.cashMovementByPaymentDate.map((m) => `${m.currency} ${m.netCashMovement}`).join(" · ")}
            </p>
          ) : null}
        </section>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <BarChartCard
          title="Tasks by status"
          caption="Point in time, all non-archived tasks in your scope"
          valueLabel="Tasks"
          data={dash.taskStatus.map((x) => ({ label: x.status, value: x.count, color: STATUS_COLOR[x.status] }))}
        />
        <BarChartCard
          title="Open tasks by priority"
          caption="Point in time"
          valueLabel="Open tasks"
          data={dash.taskPriority.map((x) => ({ label: x.priority, value: x.count, color: PRIORITY_COLOR[x.priority] }))}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {dash.workload ? (
          <Card title="Employee workload" action={{ href: "/employees", label: "Employees" }}>
            {dash.workload.length === 0 ? (
              <p className="px-5 py-8 text-sm text-muted">No one has open tasks assigned.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted">
                      <th scope="col" className="px-5 py-2.5 font-medium">Employee</th>
                      <th scope="col" className="px-3 py-2.5 text-right font-medium">Open</th>
                      <th scope="col" className="py-2.5 pl-3 pr-5 text-right font-medium">Overdue</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dash.workload.map((w) => (
                      <tr key={w.employeeId} className="border-t border-border">
                        <td className="px-5 py-2.5">
                          <Link href={`/employees/${w.employeeId}`} className="font-medium text-foreground hover:text-primary-ink">
                            {w.name}
                          </Link>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{w.open}</td>
                        <td className={w.overdue > 0 ? "py-2.5 pl-3 pr-5 text-right tabular-nums text-danger" : "py-2.5 pl-3 pr-5 text-right tabular-nums"}>{w.overdue}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        ) : null}
        <ActivityFeed items={dash.activity} />
      </div>
    </div>
  );
}
