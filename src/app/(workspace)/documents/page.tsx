import Link from "next/link";
import { AutoForm } from "@/components/ui/auto-form";
import { ControlPanel } from "@/components/ui/odoo";
import { Icon } from "@/components/ui/icons";
import { requireActor } from "@/lib/auth/require-actor";
import { DOC_KINDS, docKind, documentLibrary } from "@/modules/documents";
import { projectOptions } from "@/modules/projects";
import { LiveSearch } from "@/components/ui/live-search";

export const metadata = { title: "Documents" };

const fmtSize = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

const kinds = {
  All: ["All types", "bg-slate-500"],
  PDF: ["PDFs", "bg-rose-500"],
  Docs: ["Word & text", "bg-blue-500"],
  Sheets: ["Spreadsheets", "bg-emerald-500"],
  PPTX: ["Presentations", "bg-orange-500"],
  Images: ["Images", "bg-violet-500"],
};
const sources = { all: "All files", project: "Project files", task: "Task attachments" };
const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
type SP = { q?: string; project?: string; type?: string; source?: string; page?: string };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const kind = DOC_KINDS.find(k => k === sp.type);
  const source = sp.source === "task" || sp.source === "project" ? sp.source : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const projects = await projectOptions(actor);
  const projectId = projects.find(p => p.id === sp.project)?.id;
  const library = await documentLibrary(actor, { q, projectId, source, kind, page: parseInt(sp.page ?? "1", 10) || 1 });
  const { rows, total, page, pages } = library;
  const filtered = Boolean(q || projectId || source || kind);
  function href(patch: SP) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ q, project: projectId, type: kind, source, ...patch })) {
      if (value) params.set(key, value);
    }
    return params.size ? "/documents?" + params : "/documents";
  }

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ControlPanel crumbs={[{ label: "Documents" }]} description="Project files and task attachments" />
      <section aria-label="Documents" className="min-w-0 overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]">
        <nav aria-label="File source" className="flex flex-wrap gap-x-5 border-b border-border px-4 sm:px-6">
          {(["all", "project", "task"] as const).map(key => {
            const active = (source ?? "all") === key;
            return (
              <Link key={key} href={href({ source: key === "all" ? undefined : key })} aria-current={active ? "page" : undefined}
                className={"flex items-center gap-2 border-b-2 py-3 text-sm font-medium " + (active ? "border-primary text-primary-ink" : "border-transparent text-muted hover:text-foreground")}>
                {sources[key]}
                <span className={"rounded-md px-1.5 py-0.5 text-xs tabular-nums " + (active ? "bg-primary-soft" : "bg-background")}>{library.sources[key]}</span>
              </Link>
            );
          })}
        </nav>
        <div className="grid min-w-0 lg:grid-cols-[215px_minmax(0,1fr)]">
          <nav aria-label="File type" className="border-b border-border p-4 lg:border-r lg:border-b-0">
            <h2 className="mb-3 px-1 text-xs font-semibold uppercase tracking-wider text-muted">File type</h2>
            <div className="flex flex-wrap gap-1.5 lg:flex-col">
              {(["All", ...DOC_KINDS] as const).map(key => {
                const active = (kind ?? "All") === key;
                return (
                  <Link key={key} aria-current={active ? "page" : undefined} href={href({ type: key === "All" ? undefined : key })}
                    className={"flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-medium " + (active ? "bg-primary-soft text-primary-ink" : "text-body hover:bg-background")}>
                    <span className={"size-2 rounded-full " + kinds[key][1]} />
                    {kinds[key][0]}
                    <span className="ml-auto text-xs tabular-nums">{library.kinds[key]}</span>
                  </Link>
                );
              })}
            </div>
          </nav>
          <div className="min-w-0">
            <AutoForm label="Document filters" className="flex flex-wrap items-center gap-3 border-b border-border p-4">
              <div className="relative min-w-0 flex-[1_1_220px]">
                <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-[11px] text-muted" />
                <LiveSearch id="doc-q" label="Search documents" defaultValue={q} placeholder="Search by file name" className="h-10 w-full rounded-lg border border-field bg-surface pl-10 pr-3 text-foreground placeholder:text-muted" />
              </div>
              <select aria-label="Filter by project" name="project" key={projectId} defaultValue={projectId ?? ""}
                className="h-10 min-w-0 max-w-full flex-[1_1_160px] truncate rounded-lg border border-field bg-surface px-2.5 text-foreground sm:max-w-60">
                <option value="">All projects</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              {kind && <input type="hidden" name="type" value={kind} />}
              {source && <input type="hidden" name="source" value={source} />}
              {filtered && <a href="/documents" className="text-sm font-medium text-primary-ink hover:underline">Clear filters</a>}
            </AutoForm>
            {!rows.length ? (
              <div className="flex min-h-72 flex-col items-center justify-center gap-2 p-6 text-center">
                <span className="mb-2 grid size-14 place-items-center rounded-2xl bg-primary-soft text-primary-ink"><Icon name="projects" size={28} /></span>
                <h2 className="text-lg font-semibold">{filtered ? "No matching files" : "No documents yet"}</h2>
                <p className="max-w-sm text-sm text-muted">{filtered ? "Try another project or file type, or clear the filters." : "Files added to your projects and tasks will appear here."}</p>
                {!filtered && <div className="mt-3 flex flex-wrap justify-center gap-3">
                  <Link href="/projects" className="rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white">Browse projects</Link>
                  <Link href="/tasks" className="rounded-lg border border-field px-4 py-2.5 text-sm font-medium">Browse tasks</Link>
                </div>}
              </div>
            ) : (
              <>
                <ul className="divide-y divide-border">
                  {rows.map(file => {
                    const task = file.source === "task";
                    const type = docKind(file.mime);
                    return (
                      <li key={file.source + file.fileId} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 hover:bg-background xl:grid-cols-[auto_minmax(0,1fr)_160px_44px]">
                        <span className="relative grid size-10 place-items-center rounded-lg border border-border">
                          <Icon name="documents" size={20} />
                          <span className={"absolute right-1 bottom-1 size-2.5 rounded-full " + kinds[type][1]} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold" title={file.name}>{file.name}</p>
                          <Link href={task ? "/tasks/" + file.ownerId : "/projects/" + file.ownerId + "?tab=documents"}
                            className="block truncate text-[13px] text-primary-ink hover:underline">{task ? "Task" : "Project"} · {file.owner}</Link>
                          <p className="mt-1 text-xs text-muted">{kinds[type][0]} · {fmtSize(file.size)}</p>
                        </div>
                        <div className="col-start-2 min-w-0 text-xs text-muted xl:col-start-3">
                          <p className="truncate">{file.uploadedBy ?? "Unknown uploader"}</p>
                          <time dateTime={file.createdAt.toISOString()}>{date.format(file.createdAt)}</time>
                        </div>
                        <a href={"/api/files/" + file.fileId} aria-label={"Download " + file.name}
                          className="col-start-3 row-start-1 grid size-11 place-items-center rounded-lg border border-field text-body hover:bg-primary-soft xl:col-start-4">
                          <Icon name="download" size={18} />
                        </a>
                      </li>
                    );
                  })}
                </ul>
                <footer className="flex flex-wrap items-center gap-4 border-t border-border p-4 text-sm">
                  <span className="mr-auto text-muted">{total} {total === 1 ? "file" : "files"}</span>
                  {page > 1 && <Link href={href({ page: String(page - 1) })}>Previous</Link>}
                  {pages > 1 && <span>{page} / {pages}</span>}
                  {page < pages && <Link href={href({ page: String(page + 1) })}>Next</Link>}
                </footer>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
