import Link from "next/link";
import { FilterBar } from "@/components/ui/filter-bar";
import { Icon } from "@/components/ui/icons";
import { LiveSearch } from "@/components/ui/live-search";
import { ControlPanel } from "@/components/ui/odoo";
import { Pager } from "@/components/ui/pager";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass, inputClass, linkClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { formatMoney, toMinor } from "@/lib/money";
import { can } from "@/lib/permissions";
import { listQuotations, QUOTATION_STATUS_VALUES } from "@/modules/quotations";

export const metadata = { title: "Quotations" };

export default async function QuotationsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const actor = await requireActor();
  if (!can(actor, "quotation.view") && !can(actor, "quotation.create")) {
    return (
      <p className="rounded-lg border border-border bg-surface p-5 text-muted">
        You do not have permission to view quotations.
      </p>
    );
  }

  const sp = await searchParams;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const PAGE_SIZE = 25;
  const statusFilter = QUOTATION_STATUS_VALUES.includes(sp.status as (typeof QUOTATION_STATUS_VALUES)[number])
    ? sp.status
    : undefined;

  const { rows, total } = can(actor, "quotation.view")
    ? await listQuotations(actor, { search: sp.q, status: statusFilter, page, pageSize: PAGE_SIZE })
    : { rows: [], total: 0 };

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (n: number) =>
    `/quotations?${new URLSearchParams({
      ...(sp.q ? { q: sp.q } : {}),
      ...(statusFilter ? { status: statusFilter } : {}),
      page: String(n),
    }).toString()}`;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <ControlPanel
        crumbs={[{ label: "Quotations" }]}
        description="Prepare commercial proposals, present multiple pricing options, track client decisions, and convert accepted quotes into projects."
        search={
          <form role="search" className="relative w-full">
            <label htmlFor="quo-q" className="sr-only">
              Search quotations
            </label>
            <Icon name="search" size={18} className="pointer-events-none absolute left-3 top-[11px] text-muted" />
            <LiveSearch
              key={sp.q ?? ""}
              id="quo-q"
              defaultValue={sp.q}
              placeholder="Search quotation number, title or client"
              className="h-10 w-full rounded-lg border border-field bg-surface pl-10 pr-3 text-foreground placeholder:text-muted"
            />
          </form>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {can(actor, "quotation.create") ? (
              <Link href="/quotations/new" className={buttonClass("primary", "gap-2")}>
                <Icon name="plus" size={18} strokeWidth={2.2} />
                New quotation
              </Link>
            ) : null}
            <Link href="/quotations/services" className={buttonClass("secondary", "min-h-9")}>
              Service catalogue
            </Link>
            <Link href="/quotations/templates" className={buttonClass("secondary", "min-h-9")}>
              Templates
            </Link>
          </div>
        }
        filters={
          <FilterBar label="Filter quotations">
            {sp.q ? <input type="hidden" name="q" value={sp.q} /> : null}
            <select key={statusFilter ?? ""} name="status" defaultValue={statusFilter ?? ""} aria-label="Filter by status" className={`${inputClass} h-9 w-40`}>
              <option value="">All statuses</option>
              {QUOTATION_STATUS_VALUES.map((s) => (
                <option key={s} value={s}>
                  {s.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </FilterBar>
        }
      />

      <div tabIndex={0} className="overflow-x-auto rounded-2xl border border-border bg-surface shadow-[var(--elev-1)]">
        <table className="w-full min-w-[58rem] border-collapse text-left text-sm">
          <caption className="sr-only">Quotations</caption>
          <thead className="border-b border-border bg-background/60 text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="px-4 py-3 font-semibold">Quotation #</th>
              <th scope="col" className="px-4 py-3 font-semibold">Client</th>
              <th scope="col" className="px-4 py-3 font-semibold">Created</th>
              <th scope="col" className="px-4 py-3 font-semibold">Valid until</th>
              <th scope="col" className="px-4 py-3 text-right font-semibold">Amount</th>
              <th scope="col" className="px-4 py-3 font-semibold">Selected option</th>
              <th scope="col" className="px-4 py-3 font-semibold">Status</th>
              <th scope="col" className="px-4 py-3 font-semibold">Owner</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-muted">
                  {sp.q || statusFilter ? "No quotations match your filters." : "No quotations yet. Create your first quotation to get started."}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-t border-border hover:bg-background/50">
                  <td className="px-4 py-3">
                    <Link href={`/quotations/${r.id}`} className={`${linkClass} font-mono font-semibold`}>
                      {r.quotationNumber}
                    </Link>
                    <div className="max-w-[220px] truncate text-xs text-muted">{r.title}</div>
                  </td>
                  <td className="px-4 py-3 font-medium text-foreground">{r.clientName}</td>
                  <td className="px-4 py-3 tabular-nums text-muted">{r.issueDate}</td>
                  <td className="px-4 py-3 tabular-nums text-muted">{r.validUntil}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums">
                    {formatMoney(toMinor(r.displayAmount), r.currency)}
                  </td>
                  <td className="px-4 py-3 text-body">{r.selectedOptionTitle ?? <span className="text-muted">—</span>}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="px-4 py-3 text-body">{r.ownerName}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Pager
        page={page}
        pages={pages}
        prevHref={page > 1 ? pageHref(page - 1) : undefined}
        nextHref={page < pages ? pageHref(page + 1) : undefined}
      />
    </div>
  );
}
