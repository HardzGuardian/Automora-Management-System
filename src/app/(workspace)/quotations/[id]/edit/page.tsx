import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { ControlPanel } from "@/components/ui/odoo";
import { buttonClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { listClients } from "@/modules/clients";
import { listEmployees } from "@/modules/employees";
import { getQuotationDetail, listServices, listTemplates } from "@/modules/quotations";
import { QuotationBuilder } from "../../_components/quotation-builder";

export const metadata = { title: "Edit Quotation" };

export default async function EditQuotationPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  let quotation;
  try {
    quotation = await getQuotationDetail(actor, id);
  } catch (err) {
    if (err instanceof DomainError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  if (!can(actor, "quotation.edit_draft")) {
    return <Alert tone="warning">You do not have permission to edit draft quotations.</Alert>;
  }

  const [clientsRes, empRes, servicesRes, templates] = await Promise.all([
    can(actor, "clients.read") ? listClients(actor, { pageSize: 100 }) : Promise.resolve({ rows: [{ id: quotation.client.id, name: quotation.client.name }], total: 1 }),
    can(actor, "employees.read") ? listEmployees(actor, { status: "Active", pageSize: 100 }) : Promise.resolve({ rows: [{ id: quotation.owner.id, fullName: quotation.owner.fullName }], total: 1 }),
    listServices(actor, { status: "Active", pageSize: 100 }),
    listTemplates(actor),
  ]);

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        crumbs={[
          { label: "Quotations", href: "/quotations" },
          { label: quotation.quotationNumber, href: `/quotations/${id}` },
          { label: "Edit draft" },
        ]}
        actions={
          <Link href={`/quotations/${id}`} className={buttonClass("secondary", "min-h-9")}>
            Back to quotation
          </Link>
        }
      />

      {quotation.status !== "draft" ? (
        <Alert tone="warning">
          Only draft quotations can be edited directly. Create a new revision from the quotation page to make changes.
        </Alert>
      ) : (
        <QuotationBuilder
          clients={clientsRes.rows.map((c) => ({ id: c.id, name: c.name }))}
          employees={empRes.rows.map((e) => ({ id: e.id, fullName: e.fullName }))}
          services={servicesRes.rows}
          templates={templates}
          defaults={{
            currency: quotation.currency,
            issueDate: quotation.issueDate,
            validUntil: quotation.validUntil,
            ownerEmployeeId: quotation.owner.id,
          }}
          canSeeMargin={can(actor, "quotation.view_cost_or_margin")}
          existing={quotation}
        />
      )}
    </div>
  );
}
