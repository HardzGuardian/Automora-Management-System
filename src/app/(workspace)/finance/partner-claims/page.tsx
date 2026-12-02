import { notFound } from "next/navigation";
import { ControlPanel } from "@/components/ui/odoo";
import { StatusBadge } from "@/components/ui/status-badge";
import { cardClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import {
  listExpenseCategories,
  listFinancialAccounts,
  listPartnerClaims,
  listPartnerEligibleEmployees,
  getPartnerClaimSummary,
} from "@/modules/finance";
import { projectsOverview } from "@/modules/projects";
import { FinanceActionForm } from "../_components/finance-action-form";
import { FinanceSubnav } from "../_components/finance-subnav";
import { money } from "../../invoices/_components/finance-ui";
import {
  reimbursePartnerClaimAction,
  reverseReimbursementAction,
  reviewPartnerClaimAction,
  submitPartnerClaimAction,
} from "./actions";

export const metadata = { title: "Partner Expense Claims · Finance" };

export default async function PartnerClaimsPage() {
  const actor = await requireActor();
  if (!can(actor, "finance.partner_claims.read") && !can(actor, "finance.partner_claims.submit")) {
    notFound();
  }

  const today = todayInTz(actor.timezone);
  const [claims, summary, partners, categories, projects, accounts] = await Promise.all([
    listPartnerClaims(actor),
    getPartnerClaimSummary(actor),
    listPartnerEligibleEmployees(actor),
    listExpenseCategories(actor).catch(() => []),
    projectsOverview(actor).catch(() => []),
    listFinancialAccounts(actor).catch(() => []),
  ]);
  const currency = accounts[0]?.currency ?? "INR";
  const canApprove = can(actor, "finance.partner_claims.approve");
  const canReimburse = can(actor, "finance.partner_claims.reimburse");

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Partner claims & reimbursements" }]}
        description="Track expenses paid personally by partners, non-self approval workflow, and reimbursement settlement without double-counting operating expenses."
      />

      <FinanceSubnav actor={actor} current="partner-claims" />

      {summary.length > 0 ? (
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {summary.map((s) => (
            <div key={s.partnerEmployeeId} className={cn(cardClass, "flex flex-col gap-1")}>
              <div className="text-sm font-semibold text-foreground">{s.partnerName}</div>
              <div className="text-xs text-muted">Pending approval: {money(currency, s.pendingApprovalTotal)}</div>
              <div className="text-sm font-semibold tabular-nums text-warning">Owed (Approved unpaid): {money(currency, s.approvedUnpaidTotal)}</div>
              <div className="text-xs text-muted">Reimbursed to date: {money(currency, s.reimbursedTotal)}</div>
            </div>
          ))}
        </section>
      ) : null}

      {can(actor, "finance.partner_claims.submit") || can(actor, "finance.expenses.create") ? (
        <section className={cn(cardClass, "flex flex-col gap-3")}>
          <h2 className="m-0 text-base font-semibold">Submit personal partner expense claim</h2>
          <FinanceActionForm action={submitPartnerClaimAction} submitLabel="Submit claim" successMessage="Claim submitted for review.">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Partner employee *
                <select name="partnerEmployeeId" className={inputClass}>
                  {partners.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} {p.isPartnerRole ? "(Partner)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Expense category *
                <select name="categoryId" required className={inputClass}>
                  {categories.filter((c) => c.active).map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Project (optional)
                <select name="projectId" defaultValue="" className={inputClass}>
                  <option value="">Internal / Overhead</option>
                  {projects.map((pr) => <option key={pr.id} value={pr.id}>{pr.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Paid to (Vendor / Payee) *
                <input name="payeeName" required placeholder="e.g. Uber / Hotel / Domain" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Expense date *
                <input type="date" name="expenseDate" required defaultValue={today} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Amount *
                <input name="amount" required placeholder="2400.00" className={inputClass} />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs font-medium text-muted">
              Description *
              <input name="description" required placeholder="Business travel / client meeting expense" className={inputClass} />
            </label>
          </FinanceActionForm>
        </section>
      ) : null}

      <section aria-label="Partner claims list" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Partner expense claims ({claims.length})</h2>
        </div>
        {claims.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No partner claims submitted yet.</p>
        ) : (
          <table className="w-full min-w-[840px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Claim</th>
                <th className="p-3">Partner</th>
                <th className="p-3">Vendor / Details</th>
                <th className="p-3">Date</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3 text-right">Remaining</th>
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {claims.map((c) => (
                <tr key={c.id} className="border-t border-border">
                  <td className="p-3 font-mono text-xs">{c.claimCode}{c.expenseCode ? <span className="block text-muted">{c.expenseCode}</span> : null}</td>
                  <td className="p-3 font-medium">{c.partnerName}</td>
                  <td className="p-3">
                    {c.payeeName}
                    <span className="block text-xs text-muted">{c.description}</span>
                    {c.reviewNotes ? <span className="block text-xs text-muted">Note: {c.reviewNotes}</span> : null}
                  </td>
                  <td className="p-3">{c.expenseDate}</td>
                  <td className="p-3 text-right tabular-nums">{money(c.currency, c.amount)}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(c.currency, c.remainingAmount)}</td>
                  <td className="p-3"><StatusBadge status={c.status} /></td>
                  <td className="p-3">
                    <div className="flex flex-col gap-2">
                      {(c.status === "submitted" || c.status === "queried") && canApprove ? (
                        c.submittedBy === actor.userId ? (
                          <span className="text-xs text-muted">Awaiting peer partner approval</span>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <FinanceActionForm action={reviewPartnerClaimAction} submitLabel="Approve" className="inline-flex">
                              <input type="hidden" name="claimId" value={c.id} />
                              <input type="hidden" name="decision" value="approved" />
                            </FinanceActionForm>
                            <FinanceActionForm action={reviewPartnerClaimAction} submitLabel="Reject" variant="danger" className="flex items-center gap-1">
                              <input type="hidden" name="claimId" value={c.id} />
                              <input type="hidden" name="decision" value="rejected" />
                              <input name="notes" required placeholder="Reason" className={cn(inputClass, "h-8 w-28 text-xs")} />
                            </FinanceActionForm>
                          </div>
                        )
                      ) : null}

                      {(c.status === "approved" || c.status === "partially_reimbursed") && canReimburse ? (
                        <FinanceActionForm action={reimbursePartnerClaimAction} submitLabel="Reimburse" className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="claimId" value={c.id} />
                          <select name="accountId" className={cn(inputClass, "h-8 w-36 text-xs")}>
                            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                          <input name="amount" defaultValue={c.remainingAmount} required className={cn(inputClass, "h-8 w-24 text-xs")} />
                          <input type="date" name="reimbursementDate" defaultValue={today} required className={cn(inputClass, "h-8 w-32 text-xs")} />
                          <select name="method" defaultValue="bank_transfer" className={cn(inputClass, "h-8 w-24 text-xs")}>
                            <option value="bank_transfer">Bank</option>
                            <option value="upi">UPI</option>
                            <option value="cash">Cash</option>
                          </select>
                          <input name="reference" placeholder="Ref" className={cn(inputClass, "h-8 w-24 text-xs")} />
                        </FinanceActionForm>
                      ) : null}

                      {(c.reimbursements?.length ?? 0) > 0 && canReimburse ? (
                        <div className="flex flex-col gap-1.5 border-t border-border pt-2">
                          {c.reimbursements!.map((rb) => (
                            <FinanceActionForm key={rb.id} action={reverseReimbursementAction} submitLabel="Reverse" variant="danger" className="flex flex-wrap items-center gap-1.5">
                              <input type="hidden" name="reimbursementId" value={rb.id} />
                              <span className="text-xs text-muted">{money(c.currency, rb.amount)} · {rb.reimbursementDate}</span>
                              <input name="reason" required placeholder="Reverse reason" className={cn(inputClass, "h-8 w-32 text-xs")} />
                            </FinanceActionForm>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
