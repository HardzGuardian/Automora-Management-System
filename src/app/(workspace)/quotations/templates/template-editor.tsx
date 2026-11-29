"use client";

import { useActionState, useMemo, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { buttonClass, inputClass } from "@/components/ui/styles";
import {
  DEFAULT_TEMPLATE_CSS,
  DEFAULT_TEMPLATE_HTML,
  QUOTATION_PLACEHOLDERS,
  renderQuotationDocument,
} from "@/lib/quotations/html";
import type { TemplateDTO } from "@/modules/quotations";
import { createTemplateAction, updateTemplateAction, type ActionState } from "../actions";

const initial: ActionState = {};

export function TemplateEditor({ template }: { template?: TemplateDTO }) {
  const [state, action, pending] = useActionState(template ? updateTemplateAction : createTemplateAction, initial);
  const [htmlContent, setHtmlContent] = useState(template?.currentVersion?.htmlContent ?? DEFAULT_TEMPLATE_HTML);
  const [cssContent, setCssContent] = useState(template?.currentVersion?.cssContent ?? DEFAULT_TEMPLATE_CSS);
  const [headerHtml, setHeaderHtml] = useState(template?.currentVersion?.headerHtml ?? "");
  const [footerHtml, setFooterHtml] = useState(template?.currentVersion?.footerHtml ?? "");

  const previewHtml = useMemo(
    () =>
      renderQuotationDocument(
        { htmlContent, cssContent, headerHtml, footerHtml },
        {
          quotationNumber: "QUO-2026-000001",
          versionNumber: (template?.currentVersion?.versionNumber ?? 0) + 1,
          title: "Sample Website & Automation Proposal",
          issueDate: "2026-11-29",
          validUntil: "2026-12-13",
          currency: "INR",
          taxMode: "exclusive",
          company: {
            legalName: "Automora Tech Solutions LLP",
            displayName: "Automora",
            email: "sales@automora.example",
            phone: "+91 98200 00000",
            address: "Pune, India",
          },
          client: {
            name: "Northwind Traders",
            contactPerson: "Aarav Mehta",
            email: "aarav@northwind.example",
            phone: "+91 98200 11002",
            address: "Mumbai, India",
          },
          proposalOverview: "End-to-end redesign and workflow automation.",
          paymentTerms: "50% advance, 50% on delivery.",
          termsAndConditions: "Valid for 14 days from issue date.",
          exclusions: "Third-party hosting fees.",
          notes: "",
          options: [
            {
              id: "opt-1",
              title: "Professional",
              description: "Recommended growth package",
              scopeOfWork: "Responsive web application + WhatsApp lead integration.",
              deliverables: "Design system, Next.js app, deployment handover.",
              inclusions: "30 days post-launch support",
              exclusions: "Paid ad spend",
              deliveryTimeline: "4 weeks",
              paymentTerms: "50% advance",
              isRecommended: true,
              subtotal: "30000.00",
              discountTotal: "5000.00",
              taxTotal: "4500.00",
              adjustmentTotal: "0.00",
              grandTotal: "29500.00",
              items: [
                {
                  title: "Website Development",
                  description: "Custom responsive website",
                  quantity: "1",
                  unitPrice: "30000.00",
                  discountType: "fixed",
                  discountValue: "5000.00",
                  discountAmount: "5000.00",
                  taxRate: "18",
                  taxAmount: "4500.00",
                  lineTotal: "29500.00",
                },
              ],
            },
          ],
        },
      ),
    [htmlContent, cssContent, headerHtml, footerHtml, template?.currentVersion?.versionNumber],
  );

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <form action={action} className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-[var(--elev-1)]">
        {template ? <input type="hidden" name="id" value={template.id} /> : null}
        {state.error ? <Alert tone="error">{state.error}</Alert> : null}
        {state.saved ? <Alert tone="success">{state.message}</Alert> : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="tpl-name" label="Template name" required>
            <input id="tpl-name" name="name" required defaultValue={template?.name ?? ""} maxLength={160} className={inputClass} />
          </Field>
          <Field id="tpl-fam" label="Service family">
            <input id="tpl-fam" name="serviceFamily" defaultValue={template?.serviceFamily ?? ""} placeholder="e.g. Website Development" className={inputClass} />
          </Field>
        </div>

        <Field id="tpl-desc" label="Description">
          <input id="tpl-desc" name="description" defaultValue={template?.description ?? ""} className={inputClass} />
        </Field>

        <div className="rounded-lg border border-border bg-background p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">Supported placeholders</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {QUOTATION_PLACEHOLDERS.map((ph) => (
              <code key={ph} className="rounded bg-surface px-1.5 py-0.5 text-[11px] text-primary-ink border border-border">
                {ph}
              </code>
            ))}
          </div>
        </div>

        <Field id="tpl-html" label="HTML body" required>
          <textarea
            id="tpl-html"
            name="htmlContent"
            required
            rows={14}
            value={htmlContent}
            onChange={(e) => setHtmlContent(e.target.value)}
            className={`${inputClass} font-mono text-xs`}
          />
        </Field>

        <Field id="tpl-css" label="Print & layout CSS">
          <textarea
            id="tpl-css"
            name="cssContent"
            rows={8}
            value={cssContent}
            onChange={(e) => setCssContent(e.target.value)}
            className={`${inputClass} font-mono text-xs`}
          />
        </Field>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="tpl-head" label="Optional header HTML">
            <textarea
              id="tpl-head"
              name="headerHtml"
              rows={3}
              value={headerHtml}
              onChange={(e) => setHeaderHtml(e.target.value)}
              className={`${inputClass} font-mono text-xs`}
            />
          </Field>
          <Field id="tpl-foot" label="Optional footer HTML">
            <textarea
              id="tpl-foot"
              name="footerHtml"
              rows={3}
              value={footerHtml}
              onChange={(e) => setFooterHtml(e.target.value)}
              className={`${inputClass} font-mono text-xs`}
            />
          </Field>
        </div>

        <div>
          <button type="submit" disabled={pending} className={buttonClass("primary")}>
            {pending ? "Saving…" : template ? "Save new template version" : "Create template"}
          </button>
        </div>
      </form>

      <div className="flex flex-col gap-2 rounded-2xl border border-border bg-surface p-5 shadow-[var(--elev-1)]">
        <div className="flex items-center justify-between">
          <h2 className="m-0 text-base font-semibold">Live sandboxed preview</h2>
          <span className="text-xs text-muted">Same HTML path used for PDF export</span>
        </div>
        <iframe
          title="Template preview"
          sandbox=""
          srcDoc={previewHtml}
          className="h-[720px] w-full rounded-lg border border-border bg-white"
        />
      </div>
    </div>
  );
}
