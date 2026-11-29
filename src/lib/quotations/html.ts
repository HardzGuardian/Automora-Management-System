import { formatMoney, toMinor } from "@/lib/money";

export const QUOTATION_PLACEHOLDERS = [
  "{{company_name}}",
  "{{company_logo}}",
  "{{quotation_number}}",
  "{{quotation_date}}",
  "{{valid_until}}",
  "{{client_name}}",
  "{{contact_person}}",
  "{{service_name}}",
  "{{scope_of_work}}",
  "{{deliverables}}",
  "{{line_items}}",
  "{{pricing_options}}",
  "{{subtotal}}",
  "{{discount_total}}",
  "{{tax_total}}",
  "{{grand_total}}",
  "{{payment_terms}}",
  "{{terms_and_conditions}}",
] as const;

export function escapeHtml(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Sanitizes admin-authored template HTML or rich-text sections before rendering into preview/PDF.
 * Removes script/iframe/object/embed/style tags, inline event handlers, and unsafe URI schemes.
 */
export function sanitizeHtmlFragment(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\s*(script|iframe|object|embed|form|input|button|textarea|select|meta|link|base)[^>]*>[\s\S]*?<\/\s*\1\s*>/gi, "")
    .replace(/<\s*(script|iframe|object|embed|form|input|button|textarea|select|meta|link|base)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/(href|src)\s*=\s*(["'])\s*(?:javascript:|vbscript:|data:text\/html)[\s\S]*?\2/gi, '$1="#"');
}

export function sanitizeCss(raw: string): string {
  return raw
    .replace(/<\/\s*style/gi, "")
    .replace(/@import\b[^;]*;?/gi, "")
    .replace(/expression\s*\(/gi, "")
    .replace(/javascript\s*:/gi, "");
}

function textToHtml(text: string): string {
  const escaped = escapeHtml(text.trim());
  if (!escaped) return "<p class=\"muted\">—</p>";
  return escaped
    .split(/\n{2,}/)
    .map((p) => `<p>${p.replace(/\n/g, "<br/>")}</p>`)
    .join("");
}

export type QuotationRenderData = {
  quotationNumber: string;
  versionNumber: number;
  title: string;
  issueDate: string;
  validUntil: string;
  currency: string;
  taxMode: "exclusive" | "inclusive";
  company: {
    legalName: string;
    displayName: string;
    email: string | null;
    phone: string | null;
    address: string | null;
  };
  client: {
    name: string;
    contactPerson: string | null;
    email: string | null;
    phone: string | null;
    address: string | null;
  };
  proposalOverview: string;
  paymentTerms: string;
  termsAndConditions: string;
  exclusions: string;
  notes: string;
  selectedOptionId?: string | null;
  options: Array<{
    id: string;
    title: string;
    description: string;
    scopeOfWork: string;
    deliverables: string;
    inclusions: string;
    exclusions: string;
    deliveryTimeline: string;
    paymentTerms: string;
    isRecommended: boolean;
    subtotal: string;
    discountTotal: string;
    taxTotal: string;
    adjustmentTotal: string;
    grandTotal: string;
    items: Array<{
      title: string;
      description: string;
      quantity: string;
      unitPrice: string;
      discountType: string;
      discountValue: string;
      discountAmount: string;
      taxRate: string;
      taxAmount: string;
      lineTotal: string;
    }>;
  }>;
  acceptanceSummary?: string | null;
};

export const DEFAULT_TEMPLATE_CSS = `
@page { size: A4; margin: 14mm 14mm 16mm 14mm; }
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #1c2421;
  background: #ffffff;
  font-size: 13px;
  line-height: 1.5;
}
.doc { max-width: 820px; margin: 0 auto; padding: 24px 28px; }
.header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 24px;
  border-bottom: 2px solid #167C50;
  padding-bottom: 16px;
  margin-bottom: 20px;
}
.brand-name { font-size: 20px; font-weight: 700; color: #167C50; margin: 0 0 4px; }
.meta-box { text-align: right; font-size: 12px; color: #47544e; }
.meta-title { font-size: 20px; font-weight: 700; color: #1c2421; margin: 0 0 6px; letter-spacing: -0.01em; }
.grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 20px; }
.card { border: 1px solid #d9e0dc; border-radius: 8px; padding: 12px 14px; background: #fafcfb; break-inside: avoid; }
.card h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #5b6761; }
.section { margin-bottom: 18px; break-inside: avoid; }
.section h2 {
  margin: 0 0 8px;
  font-size: 14px;
  font-weight: 700;
  color: #167C50;
  border-bottom: 1px solid #e4e9e6;
  padding-bottom: 4px;
}
.option-card {
  border: 1px solid #d4dcd7;
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 14px;
  break-inside: avoid;
}
.option-card.recommended { border-color: #167C50; background: #f5fbf8; }
.option-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 8px; }
.option-title { font-size: 15px; font-weight: 700; color: #1c2421; }
.badge {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: #167C50;
  color: #ffffff;
}
table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12px; }
th { background: #eef3f0; color: #2b3631; text-align: left; font-weight: 600; padding: 7px 8px; border-bottom: 1px solid #cfd8d3; }
td { padding: 7px 8px; border-bottom: 1px solid #e6ebe8; vertical-align: top; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.totals { margin-top: 10px; margin-left: auto; width: 270px; font-size: 12.5px; }
.total-row { display: flex; justify-content: space-between; padding: 3px 0; }
.total-row.grand { border-top: 1.5px solid #1c2421; margin-top: 4px; padding-top: 6px; font-weight: 700; font-size: 14px; color: #167C50; }
.muted { color: #5b6761; margin: 2px 0; }
.footer { margin-top: 28px; padding-top: 12px; border-top: 1px solid #d9e0dc; font-size: 11px; color: #5b6761; display: flex; justify-content: space-between; }
@media print { .doc { padding: 0; max-width: none; } }
`;

export const DEFAULT_TEMPLATE_HTML = `
<div class="doc">
  <header class="header">
    <div>
      <div class="brand-name">{{company_name}}</div>
      <div class="muted">{{company_details}}</div>
    </div>
    <div class="meta-box">
      <div class="meta-title">QUOTATION</div>
      <div><strong>No:</strong> {{quotation_number}} (v{{version_number}})</div>
      <div><strong>Date:</strong> {{quotation_date}}</div>
      <div><strong>Valid until:</strong> {{valid_until}}</div>
    </div>
  </header>

  <div class="grid-2">
    <div class="card">
      <h3>Prepared for</h3>
      <div><strong>{{client_name}}</strong></div>
      <div class="muted">{{contact_person}}</div>
      <div class="muted">{{client_details}}</div>
    </div>
    <div class="card">
      <h3>Proposal overview</h3>
      <div><strong>{{quotation_title}}</strong></div>
      <div>{{proposal_overview}}</div>
    </div>
  </div>

  <section class="section">
    <h2>Scope &amp; Deliverables</h2>
    <div>{{scope_of_work}}</div>
    <div>{{deliverables}}</div>
  </section>

  <section class="section">
    <h2>Commercial Proposal</h2>
    {{pricing_options}}
  </section>

  <section class="section">
    <h2>Payment Terms</h2>
    {{payment_terms}}
  </section>

  <section class="section">
    <h2>Terms &amp; Conditions</h2>
    {{terms_and_conditions}}
    {{exclusions}}
  </section>

  <section class="section">
    <h2>Client Acceptance</h2>
    {{acceptance_summary}}
  </section>

  <footer class="footer">
    <span>{{company_name}}</span>
    <span>This quotation is valid until {{valid_until}}.</span>
  </footer>
</div>
`.trim();

function money(val: string, currency: string): string {
  const negative = val.startsWith("-");
  const minor = toMinor(negative ? val.slice(1) : val);
  return `${negative ? "-" : ""}${formatMoney(minor, currency)}`;
}

function renderItemsTable(items: QuotationRenderData["options"][number]["items"], currency: string): string {
  if (items.length === 0) return "<p class=\"muted\">No line items.</p>";
  const rows = items
    .map(
      (item) => `
      <tr>
        <td>
          <strong>${escapeHtml(item.title)}</strong>
          ${item.description ? `<div class="muted">${escapeHtml(item.description)}</div>` : ""}
        </td>
        <td class="num">${escapeHtml(item.quantity)}</td>
        <td class="num">${escapeHtml(money(item.unitPrice, currency))}</td>
        <td class="num">${escapeHtml(money(item.discountAmount, currency))}</td>
        <td class="num">${escapeHtml(item.taxRate)}%</td>
        <td class="num"><strong>${escapeHtml(money(item.lineTotal, currency))}</strong></td>
      </tr>`,
    )
    .join("");
  return `
    <table>
      <thead>
        <tr>
          <th>Service / Item</th>
          <th class="num">Qty</th>
          <th class="num">Unit Price</th>
          <th class="num">Discount</th>
          <th class="num">Tax</th>
          <th class="num">Total</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderOptionsBlock(data: QuotationRenderData): string {
  return data.options
    .map((opt) => {
      const isSelected = data.selectedOptionId === opt.id;
      const badge = isSelected
        ? `<span class="badge">Selected Option</span>`
        : opt.isRecommended
          ? `<span class="badge">Recommended</span>`
          : "";
      const cls = opt.isRecommended || isSelected ? "option-card recommended" : "option-card";
      return `
      <div class="${cls}">
        <div class="option-head">
          <div class="option-title">${escapeHtml(opt.title)}</div>
          <div>${badge}</div>
        </div>
        ${opt.description ? `<p class="muted">${escapeHtml(opt.description)}</p>` : ""}
        ${opt.deliveryTimeline ? `<div class="muted"><strong>Timeline:</strong> ${escapeHtml(opt.deliveryTimeline)}</div>` : ""}
        ${opt.scopeOfWork ? `<div style="margin-top:6px;"><strong>Scope:</strong> ${textToHtml(opt.scopeOfWork)}</div>` : ""}
        ${opt.deliverables ? `<div style="margin-top:4px;"><strong>Deliverables:</strong> ${textToHtml(opt.deliverables)}</div>` : ""}
        ${opt.inclusions ? `<div style="margin-top:4px;"><strong>Inclusions:</strong> ${textToHtml(opt.inclusions)}</div>` : ""}
        ${opt.exclusions ? `<div style="margin-top:4px;"><strong>Exclusions:</strong> ${textToHtml(opt.exclusions)}</div>` : ""}
        ${renderItemsTable(opt.items, data.currency)}
        <div class="totals">
          <div class="total-row"><span>Original subtotal</span><span>${escapeHtml(money(opt.subtotal, data.currency))}</span></div>
          <div class="total-row"><span>Discount</span><span>-${escapeHtml(money(opt.discountTotal, data.currency))}</span></div>
          <div class="total-row"><span>Tax (${data.taxMode === "inclusive" ? "included" : "added"})</span><span>${escapeHtml(money(opt.taxTotal, data.currency))}</span></div>
          ${opt.adjustmentTotal !== "0.00" && opt.adjustmentTotal !== "0" ? `<div class="total-row"><span>Adjustment</span><span>${escapeHtml(money(opt.adjustmentTotal, data.currency))}</span></div>` : ""}
          <div class="total-row grand"><span>Total Payable</span><span>${escapeHtml(money(opt.grandTotal, data.currency))}</span></div>
        </div>
      </div>`;
    })
    .join("");
}

export function renderQuotationDocument(
  template: { htmlContent: string; cssContent?: string; headerHtml?: string; footerHtml?: string },
  data: QuotationRenderData,
): string {
  const primaryOpt =
    data.options.find((o) => o.id === data.selectedOptionId) ??
    data.options.find((o) => o.isRecommended) ??
    data.options[0];

  const serviceNames = [...new Set(data.options.flatMap((o) => o.items.map((i) => i.title)))].join(", ");
  const companyDetails = [data.company.email, data.company.phone, data.company.address]
    .filter(Boolean)
    .map((v) => escapeHtml(v))
    .join(" · ");
  const clientDetails = [data.client.email, data.client.phone, data.client.address]
    .filter(Boolean)
    .map((v) => escapeHtml(v))
    .join(" · ");

  const tokens: Record<string, string> = {
    "{{company_name}}": escapeHtml(data.company.displayName || data.company.legalName),
    "{{company_logo}}": "",
    "{{company_details}}": companyDetails,
    "{{quotation_number}}": escapeHtml(data.quotationNumber),
    "{{version_number}}": String(data.versionNumber),
    "{{quotation_title}}": escapeHtml(data.title),
    "{{quotation_date}}": escapeHtml(data.issueDate),
    "{{valid_until}}": escapeHtml(data.validUntil),
    "{{client_name}}": escapeHtml(data.client.name),
    "{{contact_person}}": escapeHtml(data.client.contactPerson ?? ""),
    "{{client_details}}": clientDetails,
    "{{proposal_overview}}": textToHtml(data.proposalOverview),
    "{{service_name}}": escapeHtml(serviceNames),
    "{{scope_of_work}}": primaryOpt?.scopeOfWork ? textToHtml(primaryOpt.scopeOfWork) : textToHtml(data.proposalOverview),
    "{{deliverables}}": primaryOpt?.deliverables ? textToHtml(primaryOpt.deliverables) : "",
    "{{line_items}}": primaryOpt ? renderItemsTable(primaryOpt.items, data.currency) : "",
    "{{pricing_options}}": renderOptionsBlock(data),
    "{{subtotal}}": primaryOpt ? escapeHtml(money(primaryOpt.subtotal, data.currency)) : "",
    "{{discount_total}}": primaryOpt ? escapeHtml(money(primaryOpt.discountTotal, data.currency)) : "",
    "{{tax_total}}": primaryOpt ? escapeHtml(money(primaryOpt.taxTotal, data.currency)) : "",
    "{{grand_total}}": primaryOpt ? escapeHtml(money(primaryOpt.grandTotal, data.currency)) : "",
    "{{payment_terms}}": textToHtml(data.paymentTerms || primaryOpt?.paymentTerms || "As agreed upon acceptance."),
    "{{terms_and_conditions}}": textToHtml(data.termsAndConditions),
    "{{exclusions}}": data.exclusions ? `<div style="margin-top:8px;"><strong>Exclusions:</strong> ${textToHtml(data.exclusions)}</div>` : "",
    "{{acceptance_summary}}": data.acceptanceSummary
      ? `<p>${escapeHtml(data.acceptanceSummary)}</p>`
      : `<p class="muted">Client decision pending. Use the secure quotation link to select an option and confirm acceptance.</p>`,
  };

  let body = sanitizeHtmlFragment(
    `${template.headerHtml ? `<div>${template.headerHtml}</div>` : ""}${template.htmlContent}${template.footerHtml ? `<div>${template.footerHtml}</div>` : ""}`,
  );
  for (const [key, value] of Object.entries(tokens)) {
    body = body.split(key).join(value);
  }
  const css = sanitizeCss(template.cssContent || DEFAULT_TEMPLATE_CSS);

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(data.quotationNumber)} - ${escapeHtml(data.title)}</title>
<style>${css}</style>
</head>
<body>${body}</body>
</html>`;
}
