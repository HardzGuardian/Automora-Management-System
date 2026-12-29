import Link from "next/link";
import { requireActor } from "@/lib/auth/require-actor";
import { can } from "@/lib/permissions";
import { todayInTz } from "@/lib/dates";
import { calendarWork } from "@/modules/tasks";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass } from "@/components/ui/styles";
import { UpdateForm } from "./update-form";

export const metadata = { title: "Work calendar" };
const weekdays = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
const pad = (n: number) => String(n).padStart(2, "0");
const panel = "rounded-xl border border-border bg-surface";
const dateTitle = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { ...options, timeZone: "UTC" });

export default async function CalendarPage({ searchParams }: {
  searchParams: Promise<{ date?: string; task?: string; view?: string }>;
}) {
  const actor = await requireActor();
  const sp = await searchParams;
  const today = todayInTz(actor.timezone);
  const day = sp.date && /^20\d\d-\d\d-\d\d$/.test(sp.date) && Number.isFinite(Date.parse(sp.date))
    && new Date(sp.date).toISOString().startsWith(sp.date) ? sp.date : today;
  const month = day.slice(0,7);
  const [year, m] = month.split("-").map(Number);
  const offset = (new Date(Date.UTC(year, m-1, 1)).getUTCDay()+6)%7;
  const length = new Date(Date.UTC(year, m, 0)).getUTCDate();
  const shift = (n: number) => new Date(Date.UTC(year, m-1+n, 1)).toISOString().slice(0,10);
  const { work, deadlines, updates } = await calendarWork(actor, month);
  const selected = work.find(t => t.id === sp.task);
  const all = sp.view === "all";
  const href = (date: string, id?: string) => "/calendar?" + new URLSearchParams({ date, ...(id ? {task:id} : {}) });
  const scheduled = (t: typeof work[number], date: string) =>
    t.due === date || t.start === date || Boolean(t.start && t.due && t.start < date && date < t.due);
  const tasks = all ? work : work.filter(t => scheduled(t, day));
  const projects = all ? deadlines : deadlines.filter(p => p.due === day);
  const posts = updates.filter(u => u.date === day);
  const comment = can(actor, "tasks.comment");
  const attach = can(actor, "tasks.attach");
  return <div className="@container flex min-w-0 flex-col gap-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">Work calendar</h1>
        <p className="text-sm text-muted">Tasks, project deadlines and team updates · {actor.timezone}</p>
      </div>
      {(comment || attach) && <Link href={href(today) + "#report"} className={buttonClass("primary")}>Write update</Link>}
    </header>
    <div className="grid min-w-0 items-start gap-4 @[880px]:grid-cols-[minmax(0,1.65fr)_minmax(336px,1fr)]">
      <section className={panel + " min-w-0 overflow-hidden"} aria-label="Calendar">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <h2 className="text-lg font-semibold">{dateTitle(day,{month:"long",year:"numeric"})}</h2>
          <nav aria-label="Calendar month" className="flex gap-1">
            <Link className={buttonClass("secondary")} aria-label="Previous month" href={href(shift(-1))}>‹</Link>
            <Link className={buttonClass("secondary")} href={href(today)}>Today</Link>
            <Link className={buttonClass("secondary")} aria-label="Next month" href={href(shift(1))}>›</Link>
          </nav>
        </div>
        <div className="grid grid-cols-7 gap-px border-y border-border bg-border text-xs">
          {weekdays.map(w => <span key={w} className="bg-background py-2 text-center font-medium text-muted">{w}</span>)}
          {Array.from({length: Math.ceil((offset+length)/7)*7}, (_,i) => {
            const n = i-offset+1;
            if (n<1 || n>length) return <div key={i} className="bg-background"/>;
            const date = month+"-"+pad(n);
            const due = work.filter(t=>scheduled(t,date));
            const milestones = deadlines.filter(p=>p.due===date);
            const entries = updates.filter(u=>u.date===date);
            const items = [...milestones.map(p=>p.title), ...due.map(t=>t.title)];
            return <Link key={date} href={href(date)} aria-current={date===today ? "date" : undefined}
              className={"min-h-16 min-w-0 p-1 hover:bg-primary-soft sm:min-h-24 sm:p-2 " + (date===day ? "bg-primary-soft ring-2 ring-inset ring-primary" : "bg-surface")}>
              <span className={"inline-flex size-6 items-center justify-center rounded-full font-semibold " + (date===today ? "bg-primary text-white" : "")}>{n}</span>
              <div className="mt-1 flex flex-wrap gap-1 sm:hidden">{[milestones.length,due.length,entries.length].map((v,k)=>v>0 && <span key={k} className={["bg-blue-600","bg-primary","bg-amber-600"][k]+" size-1.5 rounded-full"}/>)}</div>
              <div className="hidden sm:block">
                {items.slice(0,2).map((name,j)=><div key={j} title={name} className={"mt-1 truncate rounded px-1 py-0.5 "+(j<milestones.length?"bg-blue-50 text-blue-900":"bg-primary-soft text-primary-ink")}>{name}</div>)}
                {items.length>2 && <div className="text-muted">+{items.length-2} more</div>}
                {entries.length>0 && <div className="mt-1 truncate text-amber-800">{entries.length} update{entries.length===1?"":"s"}</div>}
              </div>
              <span className="sr-only"> {date}, {due.length} tasks, {milestones.length} project deadlines, {entries.length} updates</span>
            </Link>;
          })}
        </div>
        <div className="flex flex-wrap gap-4 p-4 text-xs text-muted">
          <span><i className="inline-block size-2 rounded-full bg-blue-600" /> Project due</span>
          <span><i className="inline-block size-2 rounded-full bg-primary" /> Task</span>
          <span><i className="inline-block size-2 rounded-full bg-amber-600" /> Update</span>
        </div>
      </section>
      <aside className="flex min-w-0 flex-col gap-4">
        <section className={panel + " p-4"}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">{all ? "All work" : dateTitle(day,{weekday:"short",day:"numeric",month:"long"})}</h2>
            <Link className="text-sm font-medium text-primary-ink underline" href={href(day)+(all?"":"&view=all")}>{all?"Selected day":"All work"}</Link>
          </div>
          <p className="my-2 text-xs text-muted">{tasks.length} tasks · {projects.length} projects {all ? "including undated work" : "due"}</p>
          <div className="max-h-96 overflow-y-auto">
            {projects.map(p=><Link key={p.id} href={"/projects/"+p.id} className="block border-t border-border py-3 text-sm font-medium text-primary-ink hover:underline">Project · {p.title} · {p.due ?? "No deadline"}</Link>)}
            {tasks.map(t=><div key={t.id} className="border-t border-border py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2"><Link href={"/tasks/"+t.id} className="font-medium hover:underline">{t.title}</Link><StatusBadge status={t.status}/></div>
              <p className="my-1 text-xs text-muted">{t.project ?? "Individual"} · {t.people ?? "Unassigned"} · {t.due ?? "No deadline"}</p>
              {(comment || attach) && <Link className="font-medium text-primary-ink hover:underline" href={href(today,t.id)+"#report"}>Add update</Link>}
            </div>)}
            {!tasks.length && !projects.length && <p className="py-4 text-sm text-muted">No work scheduled. Choose All work to see tasks without deadlines.</p>}
          </div>
        </section>
        {(comment || attach) && <section id="report" className={panel+" scroll-mt-24 p-4"}>
          <h2 className="m-0 font-semibold">Post an update</h2>
          <p className="mb-3 text-xs text-muted">Today · {dateTitle(today,{day:"numeric",month:"long",year:"numeric"})}</p>
          <UpdateForm key={selected?.id} initialTask={selected?.id} comment={comment} attach={attach}
            tasks={work.map(t => ({ id: t.id, label: t.code + " · " + t.title }))} />
        </section>}
      </aside>
    </div>
    <section className={panel+" p-5"}>
      <h2 className="mb-3 font-semibold">Updates · {dateTitle(day,{day:"numeric",month:"long"})}</h2>
      {!posts.length && <p className="text-sm text-muted">No reports, comments or files posted on this day.</p>}
      {posts.map(post=><article className="border-t border-border py-3 text-sm" key={post.id}>
        <strong>{post.author ?? "Unknown"}</strong> · <Link className="text-primary-ink underline" href={"/tasks/"+post.taskId}>{post.title}</Link> · {post.at.toLocaleTimeString("en-GB",{timeZone:actor.timezone,hour:"2-digit",minute:"2-digit"})}
        {"fileId" in post ? <a className="mt-2 block break-all text-primary-ink underline" href={"/api/files/"+post.fileId}>{post.body}</a> : <p className="mt-2 whitespace-pre-wrap break-words">{post.body}</p>}
      </article>)}
    </section>
  </div>;
}
