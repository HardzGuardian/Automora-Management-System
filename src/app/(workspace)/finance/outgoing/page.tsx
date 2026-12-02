import Link from "next/link";
import { notFound } from "next/navigation";
import { ControlPanel } from "@/components/ui/odoo";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass, cardClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import {
  listExpenseCategories,
  listExpenses,
  listFinancialAccounts,
  listPayees,
  listRefunds,
} from "@/modules/finance";
import { FinanceActionForm } from "../_components/finance-action-form";
import { FinanceSubnav } from "../_components/finance-subnav";
import { money } from "../../invoices/_components/finance-ui";
import { createPayeeAction, payBillQuickAction, recordPayeeRefundAction, reviewExpenseApprovalAction, updatePayeeAction } from "./actions";

export const metadata = { title: "Payees & Outgoing · Finance" };

export default async function OutgoingPage() {
  const actor = await requireActor();
  if (!can(actor, "finance.expenses.read") && !can(actor, "finance.payees.read") && !can(actor, "finance.refunds.read")) {
    notFound();
  }

  const today = todayInTz(actor.timezone);
  const [payees, categories, accounts, unpaidExpenses, refunds] = await Promise.all([
    listPayees(actor).catch(() => []),
    listExpenseCategories(actor).catch(() => []),
    listFinancialAccounts(actor).catch(() => []),
    can(actor, "finance.expenses.read")
      ? listExpenses(actor, { pageSize: 50 }).then((r) => r.rows.filter((x) => Number(x.outstanding) > 0)).catch(() => [])
      : Promise.resolve([]),
    can(actor, "finance.refunds.read")
      ? listRefunds(actor).then((r) => r.filter((x) => x.direction === "payee_refund")).catch(() => [])
      : Promise.resolve([]),
  ]);
  const currency = accounts[0]?.currency ?? "INR";

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Payees & outgoing" }]}
        description="Vendors, utility/subscription payees, unpaid bills settlement queue, and payee refunds."
        actions={
          can(actor, "finance.expenses.create") ? (
            <Link href="/expenses/new" className={buttonClass("primary")}>Add expense</Link>
          ) : null
        }
      />

      <FinanceSubnav actor={actor} current="outgoing" />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {can(actor, "finance.payees.manage") ? (
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Add vendor / payee</h2>
            <FinanceActionForm action={createPayeeAction} submitLabel="Create payee" successMessage="Payee added.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Payee name *
                  <input name="name" required placeholder="e.g. AWS / Airtel / Freelancer" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Type
                  <select name="type" defaultValue="vendor" className={inputClass}>
                    <option value="vendor">Vendor</option>
                    <option value="contractor">Contractor</option>
                    <option value="utility">Utility</option>
                    <option value="subscription">Subscription</option>
                    <option value="government">Government / Tax</option>
                    <option value="partner">Partner</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Email
                  <input type="email" name="email" placeholder="Optional" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Tax ID / GSTIN
                  <input name="taxId" placeholder="Optional" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Default category
                  <select name="defaultCategoryId" defaultValue="" className={inputClass}>
                    <option value="">None</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Phone
                  <input name="phone" placeholder="Optional" className={inputClass} />
                </label>
              </div>
            </FinanceActionForm>
          </section>
        ) : null}

        {can(actor, "finance.refunds.record") && (payees.length > 0 || unpaidExpenses.length > 0) ? (
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Record vendor / payee refund</h2>
            <FinanceActionForm action={recordPayeeRefundAction} submitLabel="Record payee refund" successMessage="Payee refund recorded.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Payee *
                  <select name="payeeId" required className={inputClass}>
                    {payees.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Deposit account *
                  <select name="accountId" className={inputClass}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Amount *
                  <input name="amount" required placeholder="1500.00" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Date *
                  <input type="date" name="refundDate" required defaultValue={today} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Method
                  <select name="method" defaultValue="bank_transfer" className={inputClass}>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Reference
                  <input name="reference" placeholder="UTR / Ref" className={inputClass} />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Reason *
                <input name="reason" required placeholder="Subscription cancellation refund" className={inputClass} />
              </label>
              <input type="hidden" name="status" value={can(actor, "finance.refunds.confirm") ? "confirmed" : "pending"} />
            </FinanceActionForm>
          </section>
        ) : null}
      </div>

      <section aria-label="Payee directory" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Payees & vendors ({payees.length})</h2>
        </div>
        {payees.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No structured payees added yet.</p>
        ) : (
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Payee</th>
                <th className="p-3">Type</th>
                <th className="p-3">Default category</th>
                <th className="p-3 text-right">Billed</th>
                <th className="p-3 text-right">Paid</th>
                <th className="p-3 text-right">Outstanding</th>
                {can(actor, "finance.payees.manage") ? <th className="p-3">Manage</th> : null}
              </tr>
            </thead>
            <tbody>
              {payees.map((p) => (
                <tr key={p.id} className="border-t border-border align-top">
                  <td className="p-3 font-medium">
                    {p.name}
                    {!p.isActive ? <span className="ml-1.5 text-xs text-muted">(Inactive)</span> : null}
                    {p.taxId ? <span className="block text-xs text-muted">{p.taxId}</span> : null}
                  </td>
                  <td className="p-3 text-xs text-muted">{p.type}</td>
                  <td className="p-3">{p.defaultCategoryName ?? "—"}</td>
                  <td className="p-3 text-right tabular-nums">{money(currency, p.totalBilled)}</td>
                  <td className="p-3 text-right tabular-nums">{money(currency, p.totalPaid)}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(currency, p.outstanding)}</td>
                  {can(actor, "finance.payees.manage") ? (
                    <td className="p-3">
                      <details className="text-xs">
                        <summary className="cursor-pointer font-medium text-primary-ink hover:underline">Edit</summary>
                        <FinanceActionForm action={updatePayeeAction} submitLabel="Save payee" successMessage="Payee updated." className="mt-2 flex min-w-56 flex-col gap-2">
                          <input type="hidden" name="payeeId" value={p.id} />
                          <input name="name" required defaultValue={p.name} placeholder="Name" className={cn(inputClass, "h-8 text-xs")} />
                          <select name="type" defaultValue={p.type} className={cn(inputClass, "h-8 text-xs")}>
                            <option value="vendor">Vendor</option>
                            <option value="contractor">Contractor</option>
                            <option value="utility">Utility</option>
                            <option value="government">Government</option>
                            <option value="other">Other</option>
                          </select>
                          <input name="email" defaultValue={p.email ?? ""} placeholder="Email" className={cn(inputClass, "h-8 text-xs")} />
                          <input name="phone" defaultValue={p.phone ?? ""} placeholder="Phone" className={cn(inputClass, "h-8 text-xs")} />
                          <input name="taxId" defaultValue={p.taxId ?? ""} placeholder="GSTIN / Tax ID" className={cn(inputClass, "h-8 text-xs")} />
                          <select name="defaultCategoryId" defaultValue={p.defaultCategoryId ?? ""} className={cn(inputClass, "h-8 text-xs")}>
                            <option value="">No default category</option>
                            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                          <select name="isActive" defaultValue={p.isActive ? "true" : "false"} className={cn(inputClass, "h-8 text-xs")}>
                            <option value="true">Active</option>
                            <option value="false">Inactive</option>
                          </select>
                        </FinanceActionForm>
                      </details>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-label="Unpaid bills queue" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Unpaid bills & quick settlement</h2>
        </div>
        {unpaidExpenses.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No unpaid vendor bills.</p>
        ) : (
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Code</th>
                <th className="p-3">Payee</th>
                <th className="p-3">Due</th>
                <th className="p-3 text-right">Outstanding</th>
                <th className="p-3">Status</th>
                <th className="p-3">Pay / Approve</th>
              </tr>
            </thead>
            <tbody>
              {unpaidExpenses.map((e) => (
                <tr key={e.id} className="border-t border-border">
                  <td className="p-3 font-medium"><Link href={`/expenses/${e.id}`} className="hover:text-primary-ink">{e.expenseCode}</Link></td>
                  <td className="p-3">{e.payee}<span className="block text-xs text-muted">{e.description}</span></td>
                  <td className="p-3">{e.dueDate ?? "—"}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(e.currency, e.outstanding)}</td>
                  <td className="p-3"><StatusBadge status={e.status} /></td>
                  <td className="p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {can(actor, "finance.expenses.pay") ? (
                        <FinanceActionForm action={payBillQuickAction} submitLabel="Pay now" className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="expenseId" value={e.id} />
                          <select name="accountId" className={cn(inputClass, "h-8 w-36 text-xs")}>
                            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                          <input name="amount" defaultValue={e.outstanding} required className={cn(inputClass, "h-8 w-24 text-xs")} />
                          <input type="date" name="paymentDate" defaultValue={today} required className={cn(inputClass, "h-8 w-32 text-xs")} />
                          <select name="method" defaultValue="cash" className={cn(inputClass, "h-8 w-24 text-xs")}>
                            <option value="cash">Cash</option>
                            <option value="bank_transfer">Bank</option>
                            <option value="upi">UPI</option>
                          </select>
                          <input name="reference" placeholder="Ref" className={cn(inputClass, "h-8 w-24 text-xs")} />
                        </FinanceActionForm>
                      ) : null}
                      {can(actor, "finance.expenses.approve") ? (
                        <FinanceActionForm action={reviewExpenseApprovalAction} submitLabel="Approve" variant="secondary" className="inline-flex">
                          <input type="hidden" name="expenseId" value={e.id} />
                          <input type="hidden" name="decision" value="approved" />
                        </FinanceActionForm>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {refunds.length > 0 ? (
        <section aria-label="Payee refunds" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
          <div className="border-b border-border px-4 py-3"><h2 className="m-0 text-base font-semibold">Payee refunds</h2></div>
          <table className="w-full min-w-[600px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Date</th><th className="p-3">Payee</th><th className="p-3">Account</th><th className="p-3">Reason</th><th className="p-3 text-right">Amount</th><th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((rf) => (
                <tr key={rf.id} className="border-t border-border">
                  <td className="p-3">{rf.refundDate}</td>
                  <td className="p-3">{rf.payeeName ?? "—"}</td>
                  <td className="p-3">{rf.accountName}</td>
                  <td className="p-3">{rf.reason}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(currency, rf.amount)}</td>
                  <td className="p-3"><StatusBadge status={rf.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
