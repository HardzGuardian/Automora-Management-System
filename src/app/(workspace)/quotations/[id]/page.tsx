import { whatsAppConfig } from "@/modules/settings";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Alert } from "@/components/ui/alert";
import { Chatter } from "@/components/ui/chatter";
import { formatDateTime } from "@/components/ui/format";
import { Icon } from "@/components/ui/icons";
import { FieldGrid, FormView, NotebookTabs, SheetTitle, SmartButtons, StatusBar, type Stage } from "@/components/ui/odoo";
import { SectionCard } from "@/components/ui/section-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass, linkClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { formatMoney, toMinor } from "@/lib/money";
import { can } from "@/lib/permissions";
import { isWhatsAppConfigured } from "@/lib/whatsapp/client";
import { listEmployees } from "@/modules/employees";
import { getQuotationDetail } from "@/modules/quotations";
import { getQuotationDefaults } from "@/modules/settings";
import { listAssignableTeams } from "@/modules/teams";
import { auditChatterEntries } from "../../_components/audit-chatter";
import { approveQuotationAction, createRevisionAction, submitApprovalAction } from "../actions";
import {
  CancelQuotationForm,
  ConvertToProjectPanel,
  PrepareInvoicePanel,
  PublicLinkPanel,
  SendEmailPanel,
  SendWhatsAppPanel,
} from "./_components/quotation-panels";

export const metadata = { title: "Quotation" };

const TABS = ["overview", "options", "preview", "communications", "decision", "versions", "activity"] as const;
type Tab = (typeof TABS)[number];

export default async function QuotationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const actor = await requireActor();
  const { id } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(id).success) notFound();

  let quotation;
  try {
    quotation = await getQuotationDetail(actor, id);
  } catch (err) {
    if (err instanceof DomainError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const tab: Tab = TABS.includes(sp.tab as Tab) ? (sp.tab as Tab) : "overview";
  const tz = actor.timezone;
  const money = (v: string) => {
    const neg = v.startsWith("-");
    return `${neg ? "-" : ""}${formatMoney(toMinor(neg ? v.slice(1) : v), quotation.currency)}`;
  };

  const canEdit = can(actor, "quotation.edit_draft");
  const canApprove = can(actor, "quotation.approve");
  const canSend = can(actor, "quotation.send");
  const canCancel = can(actor, "quotation.cancel");
  const canConvert = can(actor, "quotation.convert_project") && can(actor, "projects.create");
  const canCreateInvoice = can(actor, "finance.invoices.create");
  const canSeeComms = can(actor, "quotation.view_communications");

  const [defaults, historyEntries, employeesRes, teamsRes] = await Promise.all([
    getQuotationDefaults(actor.companyId),
    tab === "activity" ? auditChatterEntries(actor, "quotation", id) : Promise.resolve([]),
    quotation.status === "accepted" && canConvert && can(actor, "employees.read")
      ? listEmployees(actor, { status: "Active", pageSize: 100 })
      : Promise.resolve({ rows: [], total: 0 }),
    quotation.status === "accepted" && canConvert && can(actor, "projects.members.manage")
      ? listAssignableTeams(actor, "projects.members.manage")
      : Promise.resolve([]),
  ]);

  const stageOrder = ["draft", "pending_approval", "sent", "viewed", "accepted", "converted"];
  const offPath = ["rejected", "expired", "cancelled"].includes(quotation.status);
  const currentIdx = stageOrder.indexOf(quotation.status);
  const stages: Stage[] = offPath
    ? [
        { key: "draft", label: "Draft", state: "done" },
        { key: "sent", label: "Sent", state: "done" },
        { key: quotation.status, label: quotation.status.charAt(0).toUpperCase() + quotation.status.slice(1), state: "current" },
      ]
    : stageOrder
        .filter((s) => s !== "pending_approval" || quotation.status === "pending_approval" || defaults.requireApproval)
        .map((s) => {
          const idx = stageOrder.indexOf(s);
          return {
            key: s,
            label: s === "pending_approval" ? "Pending approval" : s.charAt(0).toUpperCase() + s.slice(1),
            state: idx < currentIdx ? "done" : idx === currentIdx ? "current" : "todo",
          };
        });

  const primaryOpt =
    (quotation.selectedOptionId
      ? quotation.currentVersion.options.find((o) => o.id === quotation.selectedOptionId)
      : undefined) ??
    quotation.currentVersion.options.find((o) => o.isRecommended) ??
    quotation.currentVersion.options[0];

  const tabs = [
    { key: "overview", label: "Overview", href: `/quotations/${id}?tab=overview`, active: tab === "overview" },
    { key: "options", label: "Items & Options", href: `/quotations/${id}?tab=options`, active: tab === "options", count: quotation.currentVersion.options.length },
    { key: "preview", label: "Preview / PDF", href: `/quotations/${id}?tab=preview`, active: tab === "preview" },
    ...(canSeeComms
      ? [{ key: "communications", label: "Communications", href: `/quotations/${id}?tab=communications`, active: tab === "communications", count: quotation.communications.length }]
      : []),
    { key: "decision", label: "Client Decision", href: `/quotations/${id}?tab=decision`, active: tab === "decision", count: quotation.decisions.length },
    { key: "versions", label: "Version History", href: `/quotations/${id}?tab=versions`, active: tab === "versions", count: quotation.versions.length },
    { key: "activity", label: "Activity", href: `/quotations/${id}?tab=activity`, active: tab === "activity" },
  ];

  const whatsappConfigured = isWhatsAppConfigured(await whatsAppConfig(actor.companyId));

  return (
    <FormView
      crumbs={[{ label: "Quotations", href: "/quotations" }, { label: quotation.quotationNumber }]}
      toolbar={
        <div className="flex flex-wrap items-center gap-2">
          {quotation.status === "draft" && canEdit ? (
            <Link href={`/quotations/${id}/edit`} className={buttonClass("secondary", "min-h-9")}>
              Edit draft
            </Link>
          ) : null}
          {["sent", "viewed", "accepted", "rejected", "expired"].includes(quotation.status) && canEdit ? (
            <form action={createRevisionAction}>
              <input type="hidden" name="id" value={id} />
              <button type="submit" className={buttonClass("secondary", "min-h-9")}>
                Create new version
              </button>
            </form>
          ) : null}
          <a href={`/api/quotations/${id}/pdf`} target="_blank" rel="noreferrer" className={buttonClass("secondary", "min-h-9 gap-1.5")}>
            <Icon name="download" size={16} />
            PDF
          </a>
        </div>
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {quotation.status === "draft" && defaults.requireApproval && !quotation.currentVersion.approvedAt && canEdit ? (
            <form action={submitApprovalAction}>
              <input type="hidden" name="id" value={id} />
              <button type="submit" className={buttonClass("primary", "min-h-9")}>
                Submit for approval
              </button>
            </form>
          ) : null}
          {(quotation.status === "pending_approval" || (quotation.status === "draft" && !quotation.currentVersion.approvedAt)) && canApprove ? (
            <form action={approveQuotationAction}>
              <input type="hidden" name="id" value={id} />
              <button type="submit" className={buttonClass("primary", "min-h-9")}>
                Approve
              </button>
            </form>
          ) : null}
          {canSend && !["accepted", "rejected", "converted", "cancelled", "expired"].includes(quotation.status) ? (
            <Link href={`/quotations/${id}?tab=communications`} className={buttonClass("primary", "min-h-9")}>
              Send to client
            </Link>
          ) : null}
          {quotation.status === "accepted" && !quotation.projectLink && canConvert ? (
            <Link href={`/quotations/${id}?tab=decision`} className={buttonClass("primary", "min-h-9")}>
              Convert to Project
            </Link>
          ) : null}
          {canCancel && !["converted", "cancelled"].includes(quotation.status) ? (
            <CancelQuotationForm quotationId={id} />
          ) : null}
        </div>
      }
      statusbar={<StatusBar label="Quotation stage" stages={stages} />}
    >
      <SheetTitle
        code={`${quotation.quotationNumber} · Version ${quotation.currentVersion.versionNumber}`}
        title={quotation.title}
        badges={<StatusBadge status={quotation.status} />}
        smart={
          <SmartButtons
            items={[
              {
                icon: "finance",
                value: primaryOpt ? money(primaryOpt.grandTotal) : "—",
                label: quotation.selectedOptionId ? `Selected (${primaryOpt?.title})` : `${primaryOpt?.title ?? "Total"}`,
              },
              {
                icon: "list",
                value: quotation.currentVersion.options.length,
                label: quotation.currentVersion.options.length === 1 ? "Option" : "Options",
              },
              ...(quotation.projectLink
                ? [{ icon: "projects" as const, value: quotation.projectLink.projectCode, label: "Project", href: `/projects/${quotation.projectLink.projectId}` }]
                : []),
            ]}
          />
        }
      />

      {quotation.status === "cancelled" && quotation.cancelReason ? (
        <div className="mb-4">
          <Alert tone="warning">Cancelled: {quotation.cancelReason}</Alert>
        </div>
      ) : null}

      <NotebookTabs label="Quotation sections" tabs={tabs} />

      {tab === "overview" ? (
        <div className="flex flex-col gap-5">
          <FieldGrid
            items={[
              {
                label: "Client",
                value: can(actor, "clients.read") ? (
                  <Link href={`/clients/${quotation.client.id}`} className={linkClass}>
                    {quotation.client.name}
                  </Link>
                ) : (
                  quotation.client.name
                ),
              },
              { label: "Owner", value: quotation.owner.fullName },
              { label: "Issue date", value: quotation.issueDate },
              { label: "Valid until", value: quotation.validUntil },
              { label: "Currency", value: quotation.currency },
              { label: "Tax mode", value: quotation.taxMode === "inclusive" ? "Tax inclusive" : "Tax exclusive" },
              {
                label: "Approval",
                value: quotation.currentVersion.approvedAt
                  ? `Approved ${formatDateTime(quotation.currentVersion.approvedAt, tz)}`
                  : defaults.requireApproval
                    ? "Pending approval"
                    : "Not required",
              },
              {
                label: "Sent at",
                value: quotation.currentVersion.sentAt ? formatDateTime(quotation.currentVersion.sentAt, tz) : "Not sent yet",
              },
            ]}
          />

          {quotation.currentVersion.proposalOverview ? (
            <SectionCard title="Proposal overview">
              <p className="m-0 whitespace-pre-wrap text-sm text-body">{quotation.currentVersion.proposalOverview}</p>
            </SectionCard>
          ) : null}

          <SectionCard title="Terms & notes">
            <div className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <div className="font-semibold text-foreground">Payment terms</div>
                <p className="mt-1 whitespace-pre-wrap text-body">{quotation.currentVersion.paymentTerms || "—"}</p>
              </div>
              <div>
                <div className="font-semibold text-foreground">Terms &amp; conditions</div>
                <p className="mt-1 whitespace-pre-wrap text-body">{quotation.currentVersion.termsAndConditions || "—"}</p>
              </div>
              <div>
                <div className="font-semibold text-foreground">Exclusions</div>
                <p className="mt-1 whitespace-pre-wrap text-body">{quotation.currentVersion.exclusions || "—"}</p>
              </div>
              <div>
                <div className="font-semibold text-foreground">Internal notes (private)</div>
                <p className="mt-1 whitespace-pre-wrap text-muted">{quotation.currentVersion.internalNotes || "—"}</p>
              </div>
            </div>
          </SectionCard>
        </div>
      ) : null}

      {tab === "options" ? (
        <div className="flex min-w-0 flex-col gap-5">
          {quotation.currentVersion.options.map((opt) => (
            <SectionCard
              key={opt.id}
              title={opt.title}
              action={
                <div className="flex items-center gap-2">
                  {quotation.selectedOptionId === opt.id ? (
                    <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">Client selected</span>
                  ) : opt.isRecommended ? (
                    <span className="rounded-full bg-primary px-2.5 py-0.5 text-xs font-semibold text-white">Recommended</span>
                  ) : null}
                  <span className="font-bold tabular-nums text-primary-ink">{money(opt.grandTotal)}</span>
                </div>
              }
            >
              {opt.description ? <p className="m-0 text-sm text-muted">{opt.description}</p> : null}
              <div className="grid gap-3 text-sm sm:grid-cols-2">
                {opt.scopeOfWork ? (
                  <div>
                    <strong className="text-xs uppercase text-muted">Scope</strong>
                    <p className="m-0 mt-1 whitespace-pre-wrap">{opt.scopeOfWork}</p>
                  </div>
                ) : null}
                {opt.deliverables ? (
                  <div>
                    <strong className="text-xs uppercase text-muted">Deliverables</strong>
                    <p className="m-0 mt-1 whitespace-pre-wrap">{opt.deliverables}</p>
                  </div>
                ) : null}
              </div>
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[34rem] border-collapse text-left text-sm">
                  <thead className="bg-background text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Service / Item</th>
                      <th className="px-3 py-2 text-right font-semibold">Qty</th>
                      <th className="px-3 py-2 text-right font-semibold">Unit price</th>
                      {can(actor, "quotation.view_cost_or_margin") ? (
                        <th className="px-3 py-2 text-right font-semibold">Cost</th>
                      ) : null}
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
                        {can(actor, "quotation.view_cost_or_margin") ? (
                          <td className="px-3 py-2 text-right tabular-nums text-muted">
                            {item.costPrice ? money(item.costPrice) : "—"}
                          </td>
                        ) : null}
                        <td className="px-3 py-2 text-right tabular-nums">{money(item.discountAmount)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{item.taxRate}%</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(item.lineTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="ml-auto flex max-w-xs flex-col gap-1 text-sm">
                <div className="flex justify-between text-muted">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{money(opt.subtotal)}</span>
                </div>
                <div className="flex justify-between text-muted">
                  <span>Discount</span>
                  <span className="tabular-nums">-{money(opt.discountTotal)}</span>
                </div>
                <div className="flex justify-between text-muted">
                  <span>Tax</span>
                  <span className="tabular-nums">{money(opt.taxTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-1 font-bold text-primary-ink">
                  <span>Grand total</span>
                  <span className="tabular-nums">{money(opt.grandTotal)}</span>
                </div>
              </div>
            </SectionCard>
          ))}
        </div>
      ) : null}

      {tab === "preview" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted">
              Sandboxed HTML preview (identical document used to render the PDF).
            </span>
            <a href={`/api/quotations/${id}/pdf`} target="_blank" rel="noreferrer" className={buttonClass("secondary", "min-h-9 gap-1.5")}>
              <Icon name="download" size={16} />
              Download PDF
            </a>
          </div>
          <iframe
            title="Quotation preview"
            sandbox=""
            srcDoc={quotation.currentVersion.renderedHtml}
            className="h-[760px] w-full rounded-xl border border-border bg-white"
          />
        </div>
      ) : null}

      {tab === "communications" && canSeeComms ? (
        <div className="flex min-w-0 flex-col gap-5">
          {canSend ? <PublicLinkPanel quotation={quotation} /> : null}
          {canSend && !["accepted", "rejected", "converted", "cancelled", "expired"].includes(quotation.status) ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <SendEmailPanel quotation={quotation} />
              <SendWhatsAppPanel quotation={quotation} whatsappConfigured={whatsappConfigured} />
            </div>
          ) : null}
          <SectionCard title="Delivery log" count={quotation.communications.length}>
            {quotation.communications.length === 0 ? (
              <p className="text-sm text-muted">No messages sent yet.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                  <thead className="bg-background text-xs text-muted">
                    <tr>
                      <th className="px-3 py-2">Channel</th>
                      <th className="px-3 py-2">Recipient</th>
                      <th className="px-3 py-2">Version</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Provider ID / Error</th>
                      <th className="px-3 py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {quotation.communications.map((c) => (
                      <tr key={c.id} className="border-t border-border">
                        <td className="px-3 py-2 font-medium capitalize">{c.channel}</td>
                        <td className="px-3 py-2">{c.recipient}</td>
                        <td className="px-3 py-2">v{c.versionNumber}</td>
                        <td className="px-3 py-2">
                          <StatusBadge status={c.status === "failed" ? "rejected" : c.status === "sent" ? "sent" : "accepted"} />
                        </td>
                        <td className="px-3 py-2 text-xs">
                          {c.errorMessage ? (
                            <span className="text-danger">{c.errorMessage}</span>
                          ) : (
                            <span className="font-mono text-muted">{c.providerMessageId ?? "—"}</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-xs text-muted">{formatDateTime(c.sentAt, tz)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      ) : null}

      {tab === "decision" ? (
        <div className="flex flex-col gap-5">
          {quotation.projectLink ? (
            <Alert tone="success">
              Converted to project{" "}
              <Link href={`/projects/${quotation.projectLink.projectId}`} className={linkClass}>
                {quotation.projectLink.projectCode} · {quotation.projectLink.projectName}
              </Link>{" "}
              on {formatDateTime(quotation.projectLink.convertedAt, tz)}.
              {quotation.projectLink.invoiceId ? (
                <>
                  {" "}
                  Draft invoice:{" "}
                  <Link href={`/invoices/${quotation.projectLink.invoiceId}`} className={linkClass}>
                    Open invoice
                  </Link>
                </>
              ) : null}
            </Alert>
          ) : null}

          <SectionCard title="Client decisions" count={quotation.decisions.length}>
            {quotation.decisions.length === 0 ? (
              <p className="text-sm text-muted">No client decision recorded yet.</p>
            ) : (
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {quotation.decisions.map((d) => (
                  <li key={d.id} className="rounded-xl border border-border p-4 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <StatusBadge status={d.decision} />
                        <span className="font-medium">v{d.versionNumber}</span>
                        {d.selectedOptionTitle ? (
                          <span className="text-muted">· Selected: <strong>{d.selectedOptionTitle}</strong></span>
                        ) : null}
                      </div>
                      <span className="text-xs text-muted">{formatDateTime(d.decidedAt, tz)}</span>
                    </div>
                    {d.comment ? <p className="mb-0 mt-2 text-body">{d.comment}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>

          {quotation.status === "accepted" && !quotation.projectLink && canConvert ? (
            <ConvertToProjectPanel
              quotation={quotation}
              employees={employeesRes.rows}
              teams={teamsRes.map((t) => ({ id: t.id, name: t.label }))}
            />
          ) : null}

          {(quotation.status === "accepted" || quotation.status === "converted") && !quotation.projectLink?.invoiceId && canCreateInvoice ? (
            <PrepareInvoicePanel quotation={quotation} />
          ) : null}
        </div>
      ) : null}

      {tab === "versions" ? (
        <SectionCard title="Version history" count={quotation.versions.length}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
            {quotation.versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border px-4 py-3">
                <div>
                  <span className="font-semibold">Version {v.versionNumber}</span>
                  {v.id === quotation.currentVersion.id ? (
                    <span className="ml-2 rounded-full bg-primary-soft px-2 py-0.5 text-xs font-medium text-primary-ink">Current</span>
                  ) : null}
                  <div className="text-xs text-muted">
                    Created {formatDateTime(v.createdAt, tz)}
                    {v.approvedAt ? ` · Approved ${formatDateTime(v.approvedAt, tz)}` : ""}
                    {v.sentAt ? ` · Sent ${formatDateTime(v.sentAt, tz)}` : ""}
                  </div>
                </div>
                {v.pdfFileId ? (
                  <a href={`/api/files/${v.pdfFileId}`} className={linkClass}>
                    Snapshot PDF
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </SectionCard>
      ) : null}

      {tab === "activity" ? <Chatter title="Activity" entries={historyEntries ?? []} timeZone={tz} empty="No activity recorded yet." /> : null}
    </FormView>
  );
}
