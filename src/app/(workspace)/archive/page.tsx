import { ControlPanel } from "@/components/ui/odoo";
import { FilterPills } from "@/components/ui/filter-pills";
import { LiveSearch } from "@/components/ui/live-search";
import type { RecycleItem } from "@/modules/recycle-bin";
import { notFound } from "next/navigation";
import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { formatDateTime } from "@/components/ui/format";
import { EmptyState } from "@/components/ui/states";
import { requireActor } from "@/lib/auth/require-actor";
import { listRecycleBin } from "@/modules/recycle-bin";
import { restoreRecycleItemAction } from "../settings/recycle-bin/actions";


export const metadata = { title: "Archive" };

const categories = {
  employee: "Employees", client: "Clients", client_note: "Clients",
  task: "Tasks", task_comment: "Tasks", project: "Projects",
  task_document: "Documents", project_document: "Documents",
  team: "Teams", department: "Teams",
  expense: "Money", payee: "Money", financial_account: "Money",
  service: "Quotations", service_category: "Quotations", quotation_template: "Quotations",
} satisfies Record<RecycleItem["type"], string>;

const tabs = ["All", "Clients", "Employees", "Teams", "Projects", "Tasks", "Documents", "Money", "Quotations"];

export default async function ArchivePage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const actor = await requireActor();
  if (!actor.roles.includes("Super Admin")) notFound();
  const { tab, q = "" } = await searchParams;
  const active = tabs.find(t => t.toLowerCase() === tab) ?? "All";
  const records = await listRecycleBin(actor);
  const query = q.trim().toLowerCase();
  const matches = records.filter(r => [r.name, r.code, r.type.replaceAll("_", " ")].some(value => value?.toLowerCase().includes(query)));
  const inTab = (name: string) => name === "All" ? matches : matches.filter(r => categories[r.type] === name);
  const items = inTab(active);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ControlPanel crumbs={[{ label: "Archive" }]} description="Review removed records and restore them with their history."
        search={<LiveSearch label="Search archive" placeholder="Search by name, code or type" defaultValue={q} />}
        filters={<FilterPills label="Archive categories" pills={tabs.map(name => ({
          label: name, active: active === name, count: inTab(name).length,
          href: "/archive?" + new URLSearchParams({ tab: name.toLowerCase(), ...(query && { q }) }),
        }))} />}
      />
      {items.length === 0 ? <EmptyState title={query ? "No matching records" : active === "All" ? "Archive is empty" : "No archived records in " + active} description={query ? "Try another search or category." : "Archived and removed items will appear here."} /> : (
        <div className="@container overflow-hidden rounded-xl border border-border bg-surface">
          <table className="w-full text-left text-sm @max-[640px]:block">
            <thead className="@max-[640px]:sr-only"><tr className="text-muted"><th className="px-3 py-2">Type</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">Removed</th><th className="px-3 py-2">Action</th></tr></thead>
            <tbody className="@max-[640px]:block">{items.map((item) => (
              <tr key={`${item.type}-${item.id}`} className="border-t border-border @max-[640px]:grid @max-[640px]:grid-cols-[minmax(0,1fr)_auto] @max-[640px]:items-center @max-[640px]:py-2">
                <td className="px-3 py-2 capitalize">{item.type.replaceAll("_", " ")}</td>
                <td className="max-w-[28rem] break-words px-3 py-2 font-medium @max-[640px]:col-span-full @max-[640px]:row-start-1">{item.code ? <span className="mr-2 font-mono text-xs text-muted">{item.code}</span> : null}{item.name}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs text-muted @max-[640px]:col-start-1">{formatDateTime(item.archivedAt, actor.timezone)}</td>
                <td className="px-3 py-2 @max-[640px]:col-start-2 @max-[640px]:row-start-2 @max-[640px]:row-span-2"><ConfirmForm action={restoreRecycleItemAction} label="Restore" title={`Restore ${item.name}?`} description={item.type === "employee" ? "Restore as inactive. Sign-in remains blocked until reactivation." : item.type === "expense" ? "This expense will be included in financial reports again." : "This record will return to active lists."} confirmLabel="Restore"><input type="hidden" name="type" value={item.type} /><input type="hidden" name="id" value={item.id} /></ConfirmForm></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
