import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ControlPanel, sheetClass } from "@/components/ui/odoo";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { getClient } from "@/modules/clients";
import { ClientForm } from "../../client-form";

export const metadata = { title: "Edit client" };

export default async function EditClientPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  let client;
  try {
    client = await getClient(actor, id);
  } catch (e) {
    if (e instanceof DomainError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  }

  return (
    <div className="flex flex-col gap-4">
      <ControlPanel
        crumbs={[{ label: client.name, href: `/clients/${id}` }, { label: "Edit client" }]}
        description={<>{client.clientCode}</>}
      />
      <div data-sheet className={`${sheetClass} max-w-[720px] flex flex-col gap-5`}>
        {can(actor, "clients.update") ? (
          <ClientForm client={client} />
        ) : (
          <Alert tone="warning">You do not have permission to edit clients.</Alert>
        )}
      </div>
    </div>
  );
}
