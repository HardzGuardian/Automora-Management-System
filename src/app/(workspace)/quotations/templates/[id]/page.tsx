import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ControlPanel } from "@/components/ui/odoo";
import { SectionCard } from "@/components/ui/section-card";
import { buttonClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { getTemplate } from "@/modules/quotations";
import { toggleTemplateArchiveAction } from "../../actions";
import { TemplateEditor } from "../template-editor";

export const metadata = { title: "Quotation Template" };

export default async function QuotationTemplateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireActor();
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

  let data;
  try {
    data = await getTemplate(actor, id);
  } catch (err) {
    if (err instanceof DomainError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const canManage = can(actor, "quotation.manage_templates");

  return (
    <div className="flex flex-col gap-5">
      <ControlPanel
        crumbs={[
          { label: "Quotations", href: "/quotations" },
          { label: "Templates", href: "/quotations/templates" },
          { label: data.template.name },
        ]}
        description={data.template.serviceFamily ?? "HTML quotation template"}
        actions={
          <div className="flex flex-wrap gap-2">
            {canManage ? (
              <form action={toggleTemplateArchiveAction}>
                <input type="hidden" name="id" value={data.template.id} />
                {data.template.status === "Archived" ? <input type="hidden" name="restore" value="1" /> : null}
                <button type="submit" className={buttonClass("secondary", "min-h-9")}>
                  {data.template.status === "Archived" ? "Restore template" : "Archive template"}
                </button>
              </form>
            ) : null}
            <Link href="/quotations/templates" className={buttonClass("secondary", "min-h-9")}>
              All templates
            </Link>
          </div>
        }
      />

      {canManage ? (
        <TemplateEditor template={data.template} />
      ) : (
        <SectionCard title="Template preview">
          <p className="text-sm text-muted">You do not have permission to edit templates.</p>
        </SectionCard>
      )}

      <SectionCard title="Version history" count={data.versions.length}>
        <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
          {data.versions.map((v) => (
            <li key={v.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
              <span className="font-medium">Version {v.versionNumber}</span>
              <span className="text-xs text-muted">{v.createdAt.toLocaleString()}</span>
            </li>
          ))}
        </ul>
      </SectionCard>
    </div>
  );
}
