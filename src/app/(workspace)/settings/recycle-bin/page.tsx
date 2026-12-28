import { notFound } from "next/navigation";
import { ConfirmForm } from "@/components/ui/confirm-dialog";
import { formatDateTime } from "@/components/ui/format";
import { EmptyState } from "@/components/ui/states";
import { requireActor } from "@/lib/auth/require-actor";
import { listRecycleBin } from "@/modules/recycle-bin";
import { restoreRecycleItemAction } from "./actions";

export const metadata = { title: "Recycle bin" };

export default async function RecycleBinPage() {
  const actor = await requireActor();
  if (!actor.roles.includes("Super Admin")) notFound();
  const items = await listRecycleBin(actor);
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-2xl text-sm text-muted">Archived records stay here with their related work and history. Only administrators can restore them. There is no permanent delete action.</p>
      {items.length === 0 ? <EmptyState title="Recycle bin is empty" description="Archived records and deleted comments, notes, and documents will appear here." /> : (
        <div className="overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead><tr className="text-muted"><th className="px-3 py-2">Type</th><th className="px-3 py-2">Record</th><th className="px-3 py-2">Removed</th><th className="px-3 py-2">Action</th></tr></thead>
            <tbody>{items.map((item) => (
              <tr key={`${item.type}-${item.id}`} className="border-t border-border">
                <td className="px-3 py-2 capitalize">{item.type.replaceAll("_", " ")}</td>
                <td className="max-w-[28rem] truncate px-3 py-2">{item.code ? <span className="mr-2 font-mono text-xs text-muted">{item.code}</span> : null}{item.name}</td>
                <td className="whitespace-nowrap px-3 py-2 text-muted">{formatDateTime(item.archivedAt, actor.timezone)}</td>
                <td className="px-3 py-2"><ConfirmForm action={restoreRecycleItemAction} label="Restore" title={`Restore ${item.name}?`} description={item.type === "employee" ? "Restore as inactive. Sign-in remains blocked until reactivation." : "This record will return to active lists."} confirmLabel="Restore"><input type="hidden" name="type" value={item.type} /><input type="hidden" name="id" value={item.id} /></ConfirmForm></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
