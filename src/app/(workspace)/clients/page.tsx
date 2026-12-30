import { ControlPanel } from "@/components/ui/odoo";
import Link from "next/link";
import { FilterPills } from "@/components/ui/filter-pills";
import { Icon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { Pager } from "@/components/ui/pager";
import { buttonClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { parsePage } from "@/lib/pagination";
import { can } from "@/lib/permissions";
import { listClients } from "@/modules/clients";
import { clientProjectStatuses } from "@/modules/projects";
import { LiveSearch } from "@/components/ui/live-search";

export const metadata = { title: "Clients" };

const PAGE_SIZE = 20;
const STATUSES = ["Active", "Inactive"] as const;

/** A client reads as Active while any project runs, then On hold, then Completed (design). */
function clientStatus(projects: { status: string }[], own: string): string {
  if (projects.length === 0) return own;
  if (projects.some((p) => p.status === "Active" || p.status === "Planning")) return "Active";
  if (projects.some((p) => p.status === "On Hold")) return "On Hold";
  return "Completed";
}

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; page?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "clients.read")) {
    return <p className="rounded-lg border border-border bg-surface p-5 text-muted">You do not have access to clients.</p>;
  }
  const sp = await searchParams;
  const page = parsePage(sp.page);
  const status = STATUSES.find((s) => s === sp.status);
  const [{ rows: clients, total }, projects, ...counts] = await Promise.all([
    listClients(actor, { page, pageSize: PAGE_SIZE, search: sp.q, status }),
    clientProjectStatuses(actor),
    listClients(actor, { pageSize: 1, search: sp.q }),
    ...STATUSES.map((s) => listClients(actor, { pageSize: 1, search: sp.q, status: s })),
  ]);
  const canEdit = can(actor, "clients.update");
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (patch: { status?: string; page?: number }) => {
    const qs = new URLSearchParams();
    if (sp.q) qs.set("q", sp.q);
    const st = "status" in patch ? patch.status : status;
    if (st) qs.set("status", st);
    if (patch.page && patch.page > 1) qs.set("page", String(patch.page));
    const s = qs.toString();
    return s ? `/clients?${s}` : "/clients";
  };
  const byClient = new Map<string, { status: string }[]>();
  for (const p of projects) {
    if (!p.clientId) continue;
    const group = byClient.get(p.clientId) ?? [];
    group.push(p);
    byClient.set(p.clientId, group);
  }

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        search={
          <form role="search" aria-label="Client search" className="relative w-full">
            {status ? <input type="hidden" name="status" value={status} /> : null}
            <label htmlFor="cl-q" className="sr-only">Search clients</label>
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-[11px] text-muted" />
            <LiveSearch id="cl-q" defaultValue={sp.q} placeholder="Search clients" className="h-10 w-full rounded-lg border border-field bg-surface pl-10 pr-3 text-foreground placeholder:text-muted" />
          </form>
        }
        crumbs={[{ label: "Clients" }]}
        description={<>Every client account, their primary contact and active projects. Open a client to see their details.</>}
        actions={
          can(actor, "clients.create") ? (
            <Link href="/clients/new" className={buttonClass("primary", "gap-2")}>
              <Icon name="plus" size={18} strokeWidth={2.2} />
              New client
            </Link>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <FilterPills
          label="Filter by status"
          pills={[
            { label: "All", href: link({ status: undefined }), count: counts[0].total, active: !status },
            ...STATUSES.map((s, i) => ({ label: s, href: link({ status: s }), count: counts[i + 1].total, active: status === s })),
          ]}
        />
      </div>

      <section aria-label="Clients">
        {clients.length === 0 ? (
          <p className="rounded-2xl border border-border bg-surface px-6 py-10 text-center text-sm text-muted">
            {sp.q || status ? "No clients match this search." : "No clients yet."}
          </p>
        ) : (
          <ul className="m-0 flex list-none flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface p-0 shadow-[var(--elev-1)]">
            {clients.map((c) => {
              const list = byClient.get(c.id) ?? [];
              const derivedStatus = clientStatus(list, c.status);
              const contactLine = [c.contactPerson, c.phone].filter(Boolean).join(" · ") || "No contact yet";
              return (
                <li key={c.id} className="flex min-w-0 items-center gap-2 bg-surface pr-4 transition-colors hover:bg-primary-soft/50">
                  <div className="relative min-w-0 flex-1">
                    <div className="relative grid grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)_auto_auto] items-center gap-x-3 gap-y-1 py-4 pl-4 pr-1 hover:bg-primary-soft/50 max-md:grid-cols-[minmax(0,1fr)_auto] sm:pr-4">
                      <span className="min-w-0">
                        <span className="block break-words font-semibold text-foreground">
                          <Link href={`/clients/${c.id}`} className="after:absolute after:inset-0 hover:underline">
                            {c.name}
                          </Link>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted">
                          {c.email ?? c.clientCode}
                        </span>
                      </span>
                      <span className="min-w-0 truncate text-body max-md:hidden">{contactLine}</span>
                      <span className={c.serviceType ? "min-w-0 truncate text-body max-md:hidden" : "min-w-0 text-muted max-md:hidden"}>
                        {c.serviceType ?? "—"}
                      </span>
                      <span className="whitespace-nowrap text-xs tabular-nums text-muted max-md:hidden">
                        {list.length} {list.length === 1 ? "project" : "projects"}
                      </span>
                      <StatusBadge status={derivedStatus} />
                    </div>
                  </div>
                  {canEdit ? (
                    <Link href={`/clients/${c.id}/edit`} aria-label={`Edit ${c.name}`} className={buttonClass("secondary", "min-h-9 px-3 text-xs")}>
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
