import Link from "next/link";
import { ControlPanel } from "@/components/ui/odoo";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass, linkClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { can } from "@/lib/permissions";
import { listTemplates } from "@/modules/quotations";
import { TemplateEditor } from "./template-editor";

export const metadata = { title: "Quotation Templates" };

export default async function QuotationTemplatesPage() {
  const actor = await requireActor();
  if (!can(actor, "quotation.view") && !can(actor, "quotation.manage_templates")) {
    return <p className="rounded-lg border border-border bg-surface p-5 text-muted">You do not have access to quotation templates.</p>;
  }

  const templates = await listTemplates(actor);
  const canManage = can(actor, "quotation.manage_templates");

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        crumbs={[{ label: "Quotations", href: "/quotations" }, { label: "Templates" }]}
        description="Reusable HTML quotation templates with dynamic placeholders and version history."
        actions={
          <Link href="/quotations" className={buttonClass("secondary", "min-h-9")}>
            Back to quotations
          </Link>
        }
      />

      <SectionCard title="Templates" count={templates.length}>
        {templates.length === 0 ? (
          <p className="text-sm text-muted">No custom templates yet. A default Automora template is created automatically on first quotation.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {templates.map((t) => (
              <Link
                key={t.id}
                href={`/quotations/templates/${t.id}`}
                className="flex flex-col justify-between gap-2 rounded-xl border border-border bg-background/50 p-4 transition-colors hover:border-primary/40"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`${linkClass} font-semibold`}>{t.name}</span>
                    <StatusBadge status={t.status} />
                  </div>
                  {t.serviceFamily ? <div className="mt-1 text-xs text-muted">{t.serviceFamily}</div> : null}
                  {t.description ? <p className="mb-0 mt-1 text-xs text-body">{t.description}</p> : null}
                </div>
                <div className="text-xs text-muted">
                  Version {t.currentVersion?.versionNumber ?? 1}
                </div>
              </Link>
            ))}
          </div>
        )}
      </SectionCard>

      {canManage ? (
        <SectionCard title="Create template">
          <TemplateEditor />
        </SectionCard>
      ) : null}
    </div>
  );
}
