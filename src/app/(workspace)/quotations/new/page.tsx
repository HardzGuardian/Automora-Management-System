import Link from "next/link";
import { ControlPanel } from "@/components/ui/odoo";
import { buttonClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { addDays, todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { listClients } from "@/modules/clients";
import { listEmployees } from "@/modules/employees";
import { listServices, listTemplates } from "@/modules/quotations";
import { getCompanyProfile, getQuotationDefaults } from "@/modules/settings";
import { QuotationBuilder } from "../_components/quotation-builder";

export const metadata = { title: "New Quotation" };

export default async function NewQuotationPage() {
  const actor = await requireActor();
  if (!can(actor, "quotation.create")) {
    return (
      <p className="rounded-lg border border-border bg-surface p-5 text-muted">
        You do not have permission to create quotations.
      </p>
    );
  }

  const [clientsRes, empRes, servicesRes, templates, defaults, company] = await Promise.all([
    can(actor, "clients.read") ? listClients(actor, { pageSize: 100 }) : Promise.resolve({ rows: [], total: 0 }),
    can(actor, "employees.read") ? listEmployees(actor, { status: "Active", pageSize: 100 }) : Promise.resolve({ rows: [], total: 0 }),
    listServices(actor, { status: "Active", pageSize: 100 }),
    listTemplates(actor),
    getQuotationDefaults(actor.companyId),
    can(actor, "settings.read") ? getCompanyProfile(actor) : Promise.resolve(null),
  ]);

  const issueDate = todayInTz(actor.timezone);
  const validUntil = addDays(issueDate, defaults.defaultValidDays);
  const ownerEmployeeId = actor.employeeId ?? empRes.rows[0]?.id ?? "";

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        crumbs={[{ label: "Quotations", href: "/quotations" }, { label: "New quotation" }]}
        description="Select a client, pick services from the catalogue, customize scope and pricing variants, then save draft to preview."
        actions={
          <Link href="/quotations" className={buttonClass("secondary", "min-h-9")}>
            Back to quotations
          </Link>
        }
      />
      <QuotationBuilder
        clients={clientsRes.rows.map((c) => ({ id: c.id, name: c.name }))}
        employees={empRes.rows.map((e) => ({ id: e.id, fullName: e.fullName }))}
        services={servicesRes.rows}
        templates={templates}
        defaults={{
          currency: company?.currency ?? "INR",
          issueDate,
          validUntil,
          ownerEmployeeId,
        }}
        canSeeMargin={can(actor, "quotation.view_cost_or_margin")}
      />
    </div>
  );
}
