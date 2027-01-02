import { ControlPanel } from "@/components/ui/odoo";
import { canUseCalendar } from "@/lib/permissions/calendar";
import { redirect } from "next/navigation";
import Link from "next/link";
import { requireActor } from "@/lib/auth/require-actor";
import { can } from "@/lib/permissions";
import { Icon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { addDays, isOverdue, todayInTz } from "@/lib/dates";
import { calendarRevision, calendarWork } from "@/modules/tasks";
import { LiveCalendar } from "./live";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass } from "@/components/ui/styles";
import { UpdateForm } from "./update-form";

export const metadata = { title: "Work calendar" };
const weekdays = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const pad = (n: number) => String(n).padStart(2, "0");
const panel = "rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]";
const dateTitle = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });

export default async function CalendarPage({ searchParams }: {
  searchParams: Promise<{ date?: string; task?: string; view?: string; mode?: string }>;
}) {
  const actor = await requireActor();
  if (!canUseCalendar(actor)) redirect("/tasks");
  const sp = await searchParams;
  const today = todayInTz(actor.timezone);
  const day = sp.date && /^20\d\d-\d\d-\d\d$/.test(sp.date) && Number.isFinite(Date.parse(sp.date))
    && new Date(sp.date).toISOString().startsWith(sp.date) ? sp.date : today;
  const month = day.slice(0,7);
  const [year, m] = month.split("-").map(Number);
  const offset = (new Date(Date.UTC(year, m-1, 1)).getUTCDay()+6)%7;
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const shift = (delta: number) => {
    const last = new Date(Date.UTC(year, m + delta, 0)).getUTCDate();
    return new Date(Date.UTC(year, m - 1 + delta, Math.min(last, Number(day.slice(-2))))).toISOString().slice(0, 10);
  };
  const revision = await calendarRevision(actor);
  const { work, deadlines, updates } = await calendarWork(actor, month);
  const agenda = sp.mode === "agenda";
  const all = sp.view === "all";
  const href = (date: string, list = agenda, showAll = false, task?: string) =>
    "/calendar?" + new URLSearchParams({ date, ...(list && { mode: "agenda" }), ...(showAll && { view: "all" }), ...(task && { task }) });
  const admin = actor.roles.includes("Super Admin");
  const comment = !admin && can(actor, "tasks.comment");
  const attach = !admin && can(actor, "tasks.attach");
  const selected = work.find(t => t.id === sp.task);
  const late = (t: typeof work[number]) => isOverdue({ dueDate: t.due, status: t.status, archivedAt: null }, today);
  const days = Array.from({ length }, (_, i) => {
    const date = month + "-" + pad(i + 1);
    const tasks = work.filter(t => t.assignedDay === date || t.completedDay === date || t.due === date || t.start === date || (t.start && t.due && t.start < date && date < t.due));
    const projects = deadlines.filter(p => p.due === date);
    const posts = updates.filter(u => u.date === date);
    const entries = [
      ...projects.map(p => ({ href: `/projects/${p.id}`, title: p.title, type: "Project due", style: "bg-emerald-50 text-emerald-900" })),
      ...tasks.map(t => ({
        href: `/tasks/${t.id}`,
        title: (t.completedDay === date ? "✓ " : "") + t.title,
        type: t.completedDay === date ? "Completed" : t.due === date ? "Task due" : t.assignedDay === date ? "Assigned" : t.start === date ? "Starts" : "Task",
        style: t.completedDay === date ? "bg-success-soft text-success" : late(t) ? "bg-danger-soft text-danger" : "bg-primary-soft text-primary-ink",
      })),
    ];
    return { date, tasks, projects, posts, entries };
  });
  const current = days[Number(day.slice(-2)) - 1];
  const tasks = all ? work : current.tasks;
  const projects = all ? deadlines : current.projects;
  const busyDays = days.filter(d => d.entries.length || d.posts.length);
  const next = [...work.flatMap(t => [t.start, t.due]), ...deadlines.map(p => p.due)]
    .filter((d): d is string => !!d && d > day).sort()[0];
  const shortDate = (date: string) => dateTitle(date, { day: "numeric", month: "short" });
  const heading = dateTitle(day, { weekday: "short", day: "numeric", month: "long" });
  const formatCount = (n: number, word: string) => n + " " + word + (n === 1 ? "" : "s");
  const tab = (active: boolean) => cn("inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[13px] font-medium",
    active ? "bg-surface text-primary-ink shadow-[var(--elev-2)]" : "text-muted hover:text-foreground");
  const arrow = "inline-flex size-9 items-center justify-center rounded-lg border border-border bg-surface text-body hover:bg-background";
  return (
    <div className="@container flex min-w-0 flex-col gap-4">
      <LiveCalendar revision={revision} />
      <ControlPanel crumbs={[{ label: "Work calendar" }]}
        description={<>{admin ? "Company schedule" : "My schedule"} · {dateTitle(today, { weekday: "long", day: "numeric", month: "long" })} · {actor.timezone}</>}
        actions={(comment || attach) && <Link href="#report" className={buttonClass("primary")}>
          <Icon name="plus" size={17} /> Write update
        </Link>}
      />
      <div className="grid min-w-0 items-start gap-4 @[900px]:grid-cols-[minmax(0,1fr)_340px] @[1150px]:grid-cols-[minmax(0,1fr)_376px]">
        <section className={panel + " @container/month min-w-0 overflow-hidden"} aria-label="Calendar">
          <header className="flex flex-wrap items-center justify-between gap-3 p-4">
            <h2 className="m-0 text-lg font-semibold tracking-tight">{dateTitle(day, { month: "long", year: "numeric" })}</h2>
            <nav aria-label="Calendar month" className="flex items-center gap-1">
              <Link className={arrow} aria-label="Previous month" href={href(shift(-1))}><Icon name="chevronLeft" size={17} /></Link>
              <Link className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-sm font-medium hover:bg-background" href={href(today)}>Today</Link>
              <Link className={arrow} aria-label="Next month" href={href(shift(1))}><Icon name="chevronRight" size={17} /></Link>
            </nav>
            <nav aria-label="Calendar view" className="flex rounded-xl bg-background p-1">
              <Link className={tab(!agenda)} href={href(day, false)} aria-current={!agenda ? "page" : undefined}><Icon name="calendar" size={15} />Month</Link>
              <Link className={tab(agenda)} href={href(day, true)} aria-current={agenda ? "page" : undefined}><Icon name="list" size={15} />Agenda</Link>
            </nav>
          </header>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-4 text-xs text-muted">
            <span><i className="mr-1 inline-block size-2 rounded-full bg-primary" />{formatCount(new Set(days.flatMap(d => d.tasks.map(t => t.id))).size, "task")}</span>
            <span className="font-medium text-success">✓ {work.filter(t => t.completedDay?.startsWith(month)).length} completed</span>
            <span><i className="mr-1 inline-block size-2 rounded-full bg-emerald-600" />{formatCount(deadlines.filter(p => p.due?.startsWith(month)).length, "project deadline")}</span>
            <span><i className="mr-1 inline-block size-2 rounded-full bg-amber-600" />{formatCount(updates.length, "update")}</span>
          </div>
          {agenda ? (
            <div className="max-h-[640px] divide-y divide-border overflow-y-auto border-t border-border">
              {!busyDays.length && <p className="p-8 text-center text-sm text-muted">No scheduled work or updates this month.</p>}
              {busyDays.map(d => (
                <div key={d.date}
                  className={cn("flex items-start gap-4 p-4 hover:bg-background", d.date === day && "bg-primary-soft/50")}>
                  <Link href={href(d.date) + "#schedule"} aria-current={d.date === day ? "date" : undefined} className="flex w-12 shrink-0 flex-col items-center text-xs font-medium text-muted">
                    {dateTitle(d.date, { weekday: "short" })}
                    <span className="text-xl font-semibold text-foreground">{Number(d.date.slice(-2))}</span>
                  </Link>
                  <span className="flex min-w-0 flex-1 flex-col gap-2">
                    {d.entries.map((e, j) => <Link href={e.href} key={j} className="hover:underline flex flex-wrap items-center gap-2 text-sm font-medium [overflow-wrap:anywhere]">
                      <span className={cn("rounded-md px-2 py-1 text-xs", e.style)}>{e.type}</span>{e.title}
                    </Link>)}
                    {!!d.posts.length && <span className="text-xs font-medium text-amber-800">{formatCount(d.posts.length, "update")}</span>}
                  </span>
                  <Link href={href(d.date) + "#schedule"} aria-label={"View day " + d.date} className={arrow}><Icon name="chevronRight" size={16} /></Link>
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-px border-t border-border bg-border text-xs">
              {weekdays.map(w => <span key={w} className="bg-background py-2.5 text-center font-semibold text-muted">{w}</span>)}
              {Array.from({ length: Math.ceil((offset + length) / 7) * 7 }, (_, i) => {
                const d = days[i - offset];
                if (!d) return <div key={i} className="bg-background" />;
                const active = d.date === day;
                return (
                  <div key={d.date}
                    className={cn("relative min-h-14 min-w-0 p-1 text-center @min-[510px]/month:h-[120px] @min-[510px]/month:p-2 @min-[510px]/month:text-left",
                      active ? "bg-primary-soft/40 ring-1 ring-inset ring-primary/40" : i % 7 > 4 ? "bg-[#f9faff] hover:bg-primary-soft/40" : "bg-surface hover:bg-primary-soft/40")}>
                    <Link href={href(d.date) + "#schedule"} aria-current={active ? "date" : undefined} className="after:absolute after:inset-0">
                    <span className={cn("inline-flex size-6 items-center justify-center rounded-full font-semibold", active ? "bg-primary text-white" : d.date === today && "text-primary ring-1 ring-inset ring-primary")}>{i - offset + 1}</span>
                    <span className="sr-only"> {dateTitle(d.date, { month: "long", year: "numeric" })}, {formatCount(d.tasks.length, "task")}, {formatCount(d.projects.length, "project deadline")}, {formatCount(d.posts.length, "update")}</span>
                    </Link>
                    <span className="pointer-events-none mt-1 flex items-center justify-center gap-1 @min-[510px]/month:hidden">
                      {!!d.tasks.length && <span className="text-[10px] font-semibold text-primary">{d.tasks.length}</span>}
                      {!!d.projects.length && <i className="size-1.5 rounded-full bg-emerald-600" />}
                      {!!d.posts.length && <i className="size-1.5 rounded-full bg-amber-600" />}
                    </span>
                    <div className="mt-1 hidden min-w-0 space-y-1 @min-[510px]/month:block">
                      {d.entries.slice(0, 2).map(e => (
                        <Link key={e.href} href={e.href}
                          className={cn("relative block truncate rounded-md border-l-[3px] px-1.5 py-1 text-xs font-medium leading-4 hover:underline focus-visible:z-10",
                            e.style, "border-current")}>
                          <span className="sr-only">{e.type} · </span>{e.title}
                        </Link>
                      ))}
                      {(d.entries.length > 2 || !!d.posts.length) && (
                        <Link href={href(d.date) + "#schedule"} className="relative flex items-center justify-between gap-1 whitespace-nowrap text-[11px] font-medium leading-4 text-muted hover:underline">
                          {d.entries.length > 2 && <span>+{d.entries.length - 2}<span className="hidden @min-[700px]/month:inline"> more</span></span>}
                          {!!d.posts.length && <span className="ml-auto flex items-center gap-1 text-amber-800">
                            <i className="size-1.5 rounded-full bg-amber-600" />{d.posts.length}<span className="sr-only">updates</span>
                          </span>}
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <aside className="flex min-w-0 flex-col gap-4">
          <section id="schedule" className={panel + " scroll-mt-20 p-4"}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 font-semibold">{all ? "All work" : heading}</h2>
              <Link className="text-[13px] font-medium text-primary-ink hover:underline" href={href(day, agenda, !all) + "#schedule"}>
                {all ? "Selected day" : "All work"}
              </Link>
            </div>
            {!all && <nav aria-label="Day navigation" className="mt-3 flex items-center gap-1.5">
              <Link className={arrow} aria-label="Previous day" href={href(addDays(day, -1)) + "#schedule"}><Icon name="chevronLeft" size={15} /></Link>
              <Link className={arrow} aria-label="Next day" href={href(addDays(day, 1)) + "#schedule"}><Icon name="chevronRight" size={15} /></Link>
              <span className="ml-auto text-xs text-muted">{formatCount(tasks.length, "task")} · {formatCount(projects.length, "project")}</span>
            </nav>}
            <div className="mt-3 max-h-80 divide-y divide-border overflow-y-auto [overflow-wrap:anywhere]">
              {projects.map(p => <Link key={p.id} href={"/projects/" + p.id} className="block py-3 text-sm font-semibold hover:underline">
                <span className="mb-1 block text-xs font-medium text-success">Project deadline · {p.due ? shortDate(p.due) : "No date"}</span>{p.title}
              </Link>)}
              {tasks.map(t => <div key={t.id} className="py-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={"/tasks/" + t.id} className="font-semibold hover:underline">{t.title}</Link>
                  <StatusBadge status={t.status} overdue={late(t)} />
                </div>
                {admin && <p className="mt-1 text-xs font-medium text-body">{t.people ? "Assigned to " + t.people : "Unassigned"}</p>}
                <p className="my-1 text-xs text-muted">{t.project ?? "Individual"} · {t.due ? "Due " + shortDate(t.due) : "No deadline"}</p>
                {t.completedAt && <p className="mt-1 text-xs font-medium text-success">
                  Completed{t.completedBy ? " by " + t.completedBy : ""} · {t.completedAt.toLocaleString("en-GB", { timeZone: actor.timezone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}
                </p>}
                {(comment || attach) && <Link className="text-[13px] font-medium text-primary-ink hover:underline" href={href(day, agenda, all, t.id) + "#report"}>Add update</Link>}
              </div>)}
              {!tasks.length && !projects.length && <div className="rounded-xl bg-background p-4 text-sm text-muted">
                <p>{all ? "No assigned work yet." : "No work scheduled for this day."}</p>
                {!all && (next ? <Link className="mt-2 inline-flex items-center gap-1 font-medium text-primary-ink" href={href(next) + "#schedule"}>
                  Next scheduled work · {shortDate(next)} <Icon name="arrowRight" size={14} />
                </Link> : <Link className="mt-2 block font-medium text-primary-ink" href={href(day, agenda, true) + "#schedule"}>Check undated assignments</Link>)}
              </div>}
            </div>
          </section>
          {(comment || attach) && <section id="report" className={panel + " scroll-mt-20 p-4"}>
            <h2 className="m-0 font-semibold">Post an update</h2>
            <p className="mb-4 mt-1 text-xs text-muted">Posts are recorded today, {shortDate(today)}.</p>
            <UpdateForm today={today} initialTask={selected?.id} comment={comment} attach={attach}
              tasks={work.map(t => ({ id: t.id, label: t.code + " · " + t.title }))} />
          </section>}
        </aside>
      </div>
      <section className={panel + " p-5"} id="updates">
        <h2 className="m-0 font-semibold">Updates · {heading}</h2>
        {!current.posts.length && <p className="mt-2 text-sm text-muted">No reports, comments or files posted on this day.</p>}
        {current.posts.map(post => <article className="mt-4 flex items-start gap-3 border-t border-border pt-4 text-sm" key={post.id}>
          <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-ink">
            <Icon name={post.fileId ? "documents" : "comment"} size={18} />
          </span>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <strong>{post.author ?? "Unknown"}</strong>
              {post.taskId ? (
                <Link className="font-medium text-primary-ink hover:underline" href={"/tasks/" + post.taskId}>{post.title}</Link>
              ) : (
                <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-900">Custom update</span>
              )}
              <time className="ml-auto text-xs text-muted">{post.at.toLocaleTimeString("en-GB", { timeZone: actor.timezone, hour: "2-digit", minute: "2-digit" })}</time>
            </div>
            {post.body ? <p className="mt-1 whitespace-pre-wrap">{post.body}</p> : null}
            {post.fileId ? <a className="mt-2 inline-flex items-center gap-2 break-all font-medium text-primary-ink hover:underline" href={"/api/files/" + post.fileId}><Icon name="download" size={16} />{post.fileName ?? "Attachment"}</a> : null}
          </div>
        </article>)}
      </section>
    </div>
  );
}
