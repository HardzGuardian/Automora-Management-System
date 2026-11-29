import { Alert } from "@/components/ui/alert";
import { Icon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass } from "@/components/ui/styles";
import { formatMoney, toMinor } from "@/lib/money";
import { DomainError } from "@/lib/errors";
import { getPublicQuotationByToken } from "@/modules/quotations";
import { PublicDecisionForm } from "./decision-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Quotation" };

export default async function PublicQuotationPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  let quotation;
  let errorMsg: string | null = null;
  try {
    quotation = await getPublicQuotationByToken(token, true);
  } catch (err) {
    if (err instanceof DomainError) errorMsg = err.message;
    else errorMsg = "Unable to load this quotation.";
  }

  if (!quotation) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-border bg-surface p-8 shadow-[var(--elev-1)]">
          <h1 className="m-0 text-xl font-semibold text-foreground">Quotation unavailable</h1>
          <p className="mt-2 text-sm text-muted">{errorMsg}</p>
        </div>
      </main>
    );
  }

  const money = (v: string) => {
    const neg = v.startsWith("-");
    return `${neg ? "-" : ""}${formatMoney(toMinor(neg ? v.slice(1) : v), quotation.currency)}`;
  };

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-border bg-surface p-6 shadow-[var(--elev-1)]">
        <div>
          <p className="m-0 text-xs font-semibold uppercase tracking-wider text-primary-ink">{quotation.company.displayName}</p>
          <h1 className="m-0 mt-1 text-2xl font-bold tracking-tight text-foreground">{quotation.title}</h1>
          <p className="m-0 mt-1 text-sm text-muted">
            {quotation.quotationNumber} (v{quotation.versionNumber}) · Prepared for{" "}
            <strong className="text-foreground">{quotation.client.name}</strong>
            {quotation.client.contactPerson ? ` (${quotation.client.contactPerson})` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <StatusBadge status={quotation.status} />
          <a href={`/api/q/${encodeURIComponent(token)}/pdf`} className={buttonClass("secondary", "min-h-9 gap-1.5")}>
            <Icon name="download" size={16} />
            Download PDF
          </a>
        </div>
      </header>

      {quotation.decisionSummary ? (
        <Alert tone={quotation.decisionSummary.decision === "accepted" ? "success" : "warning"}>
          {quotation.decisionSummary.decision === "accepted"
            ? `Accepted${quotation.decisionSummary.selectedOptionTitle ? ` (${quotation.decisionSummary.selectedOptionTitle})` : ""} on ${quotation.decisionSummary.decidedAt.toLocaleDateString()}.`
            : `Declined on ${quotation.decisionSummary.decidedAt.toLocaleDateString()}.`}
          {quotation.decisionSummary.comment ? ` Note: "${quotation.decisionSummary.comment}"` : ""}
        </Alert>
      ) : quotation.status === "expired" ? (
        <Alert tone="warning">
          This quotation expired on {quotation.validUntil}. Contact {quotation.company.displayName} if you need an updated proposal.
        </Alert>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Issue date</div>
          <div className="mt-1 font-semibold tabular-nums">{quotation.issueDate}</div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Valid until</div>
          <div className="mt-1 font-semibold tabular-nums">{quotation.validUntil}</div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted">Prepared by</div>
          <div className="mt-1 font-semibold">{quotation.company.legalName}</div>
          {quotation.company.email ? <div className="text-xs text-muted">{quotation.company.email}</div> : null}
        </div>
      </section>

      {quotation.proposalOverview ? (
        <section className="rounded-2xl border border-border bg-surface p-6 shadow-[var(--elev-1)]">
          <h2 className="m-0 text-base font-semibold text-foreground">Proposal overview</h2>
          <p className="mb-0 mt-2 whitespace-pre-wrap text-sm text-body">{quotation.proposalOverview}</p>
        </section>
      ) : null}

      <section className="flex min-w-0 flex-col gap-4">
        <h2 className="m-0 text-lg font-semibold text-foreground">
          {quotation.options.length > 1 ? "Pricing options" : "Commercial proposal"}
        </h2>
        <div className="grid min-w-0 gap-4">
          {quotation.options.map((opt) => {
            const selected = quotation.selectedOptionId === opt.id;
            return (
              <article
                key={opt.id}
                className={`min-w-0 rounded-2xl border bg-surface p-6 shadow-[var(--elev-1)] ${
                  selected || opt.isRecommended ? "border-primary" : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="m-0 text-lg font-semibold text-foreground">{opt.title}</h3>
                    {opt.description ? <p className="mb-0 mt-1 text-sm text-muted">{opt.description}</p> : null}
                  </div>
                  <div className="flex items-center gap-2">
                    {selected ? (
                      <span className="rounded-full bg-success-soft px-3 py-1 text-xs font-semibold text-success">Selected</span>
                    ) : opt.isRecommended ? (
                      <span className="rounded-full bg-primary px-3 py-1 text-xs font-semibold text-white">Recommended</span>
                    ) : null}
                    <span className="text-xl font-bold tabular-nums text-primary-ink">{money(opt.grandTotal)}</span>
                  </div>
                </div>

                <div className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                  {opt.scopeOfWork ? (
                    <div className="rounded-lg bg-background p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Scope of work</div>
                      <p className="mb-0 mt-1 whitespace-pre-wrap text-body">{opt.scopeOfWork}</p>
                    </div>
                  ) : null}
                  {opt.deliverables ? (
                    <div className="rounded-lg bg-background p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Deliverables</div>
                      <p className="mb-0 mt-1 whitespace-pre-wrap text-body">{opt.deliverables}</p>
                    </div>
                  ) : null}
                  {opt.inclusions ? (
                    <div className="rounded-lg bg-background p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Inclusions</div>
                      <p className="mb-0 mt-1 whitespace-pre-wrap text-body">{opt.inclusions}</p>
                    </div>
                  ) : null}
                  {opt.exclusions ? (
                    <div className="rounded-lg bg-background p-3">
                      <div className="text-xs font-semibold uppercase tracking-wide text-muted">Exclusions</div>
                      <p className="mb-0 mt-1 whitespace-pre-wrap text-body">{opt.exclusions}</p>
                    </div>
                  ) : null}
                </div>

                {opt.deliveryTimeline ? (
                  <p className="mb-0 mt-3 text-xs text-muted">
                    <strong>Estimated timeline:</strong> {opt.deliveryTimeline}
                  </p>
                ) : null}

                <div className="mt-4 overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                    <thead className="bg-background text-xs text-muted">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Service / Item</th>
                        <th className="px-3 py-2 text-right font-semibold">Qty</th>
                        <th className="px-3 py-2 text-right font-semibold">Unit price</th>
                        <th className="px-3 py-2 text-right font-semibold">Discount</th>
                        <th className="px-3 py-2 text-right font-semibold">Tax</th>
                        <th className="px-3 py-2 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {opt.items.map((item) => (
                        <tr key={item.id} className="border-t border-border">
                          <td className="px-3 py-2">
                            <div className="font-medium text-foreground">{item.title}</div>
                            {item.description ? <div className="text-xs text-muted">{item.description}</div> : null}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">{item.quantity}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(item.unitPrice)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{money(item.discountAmount)}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{item.taxRate}%</td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(item.lineTotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-3 ml-auto flex max-w-xs flex-col gap-1 text-sm">
                  <div className="flex justify-between text-muted">
                    <span>Original price</span>
                    <span className="tabular-nums">{money(opt.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-muted">
                    <span>Discount</span>
                    <span className="tabular-nums">-{money(opt.discountTotal)}</span>
                  </div>
                  <div className="flex justify-between text-muted">
                    <span>Tax ({quotation.taxMode === "inclusive" ? "included" : "added"})</span>
                    <span className="tabular-nums">{money(opt.taxTotal)}</span>
                  </div>
                  {opt.adjustmentTotal !== "0.00" && opt.adjustmentTotal !== "0" ? (
                    <div className="flex justify-between text-muted">
                      <span>Adjustment</span>
                      <span className="tabular-nums">{money(opt.adjustmentTotal)}</span>
                    </div>
                  ) : null}
                  <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-primary-ink">
                    <span>Total payable</span>
                    <span className="tabular-nums">{money(opt.grandTotal)}</span>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {(quotation.paymentTerms || quotation.termsAndConditions || quotation.exclusions) ? (
        <section className="grid gap-4 rounded-2xl border border-border bg-surface p-6 shadow-[var(--elev-1)] sm:grid-cols-2">
          {quotation.paymentTerms ? (
            <div>
              <h3 className="m-0 text-sm font-semibold text-foreground">Payment terms</h3>
              <p className="mb-0 mt-1 whitespace-pre-wrap text-sm text-body">{quotation.paymentTerms}</p>
            </div>
          ) : null}
          {quotation.termsAndConditions ? (
            <div>
              <h3 className="m-0 text-sm font-semibold text-foreground">Terms &amp; conditions</h3>
              <p className="mb-0 mt-1 whitespace-pre-wrap text-sm text-body">{quotation.termsAndConditions}</p>
            </div>
          ) : null}
          {quotation.exclusions ? (
            <div className="sm:col-span-2">
              <h3 className="m-0 text-sm font-semibold text-foreground">Exclusions</h3>
              <p className="mb-0 mt-1 whitespace-pre-wrap text-sm text-body">{quotation.exclusions}</p>
            </div>
          ) : null}
        </section>
      ) : null}

      {quotation.canRespond ? <PublicDecisionForm token={token} quotation={quotation} /> : null}
    </main>
  );
}
