import Link from "next/link";
import { notFound } from "next/navigation";
import { ControlPanel } from "@/components/ui/odoo";
import { StatusBadge } from "@/components/ui/status-badge";
import { cardClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import {
  getReceivablesAging,
  listClientAdvances,
  listFinancialAccounts,
  listInvoiceClients,
  listRefunds,
} from "@/modules/finance";
import { FinanceActionForm } from "../_components/finance-action-form";
import { FinanceSubnav } from "../_components/finance-subnav";
import { money } from "../../invoices/_components/finance-ui";
import {
  allocateAdvanceAction,
  confirmRefundAction,
  recordClientAdvanceAction,
  recordClientRefundAction,
  reverseRefundAction,
} from "./actions";

export const metadata = { title: "Receivables & Advances · Finance" };

export default async function ReceivablesPage() {
  const actor = await requireActor();
  if (!can(actor, "finance.invoices.read") && !can(actor, "finance.payments.read") && !can(actor, "finance.refunds.read")) {
    notFound();
  }

  const today = todayInTz(actor.timezone);
  const [aging, advances, accounts, clients, refunds] = await Promise.all([
    getReceivablesAging(actor, today),
    can(actor, "finance.payments.read") ? listClientAdvances(actor).catch(() => []) : Promise.resolve([]),
    listFinancialAccounts(actor).catch(() => []),
    can(actor, "finance.invoices.read") ? listInvoiceClients(actor).catch(() => []) : Promise.resolve([]),
    can(actor, "finance.refunds.read") ? listRefunds(actor).then((r) => r.filter((x) => x.direction === "client_refund")).catch(() => []) : Promise.resolve([]),
  ]);
  const currency = accounts[0]?.currency ?? "INR";

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Receivables & advances" }]}
        description="Client aging buckets, unallocated client advances, advance-to-invoice allocation, and client refunds."
      />

      <FinanceSubnav actor={actor} current="receivables" />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <div className={cardClass}><div className="text-xs text-muted">Not due</div><div className="mt-1 text-lg font-semibold tabular-nums">{money(currency, aging.totals.notDue)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">1–30 days</div><div className="mt-1 text-lg font-semibold tabular-nums">{money(currency, aging.totals.days1To30)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">31–60 days</div><div className="mt-1 text-lg font-semibold tabular-nums text-warning">{money(currency, aging.totals.days31To60)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">61–90 days</div><div className="mt-1 text-lg font-semibold tabular-nums text-danger">{money(currency, aging.totals.days61To90)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">90+ days</div><div className="mt-1 text-lg font-semibold tabular-nums text-danger">{money(currency, aging.totals.days90Plus)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">Advances held</div><div className="mt-1 text-lg font-semibold tabular-nums text-primary-ink">{money(currency, aging.totals.totalUnallocatedAdvances)}</div></div>
      </section>

      <section aria-label="Client aging breakdown" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Client receivables aging (as of {aging.asOfDate})</h2>
        </div>
        {aging.clients.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No open client receivables or advances.</p>
        ) : (
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Client</th>
                <th className="p-3 text-right">Invoices</th>
                <th className="p-3 text-right">Not due</th>
                <th className="p-3 text-right">1–30d</th>
                <th className="p-3 text-right">31–60d</th>
                <th className="p-3 text-right">61–90d</th>
                <th className="p-3 text-right">90+d</th>
                <th className="p-3 text-right">Total due</th>
                <th className="p-3 text-right">Advances</th>
                <th className="p-3 text-right">Net receivable</th>
              </tr>
            </thead>
            <tbody>
              {aging.clients.map((c) => (
                <tr key={c.clientId} className="border-t border-border">
                  <td className="p-3 font-medium">
                    <Link href={`/clients/${c.clientId}`} className="hover:text-primary-ink">{c.clientName}</Link>
                  </td>
                  <td className="p-3 text-right tabular-nums">{c.invoiceCount}</td>
                  <td className="p-3 text-right tabular-nums">{c.notDue}</td>
                  <td className="p-3 text-right tabular-nums">{c.days1To30}</td>
                  <td className="p-3 text-right tabular-nums">{c.days31To60}</td>
                  <td className="p-3 text-right tabular-nums">{c.days61To90}</td>
                  <td className="p-3 text-right tabular-nums">{c.days90Plus}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(currency, c.totalOutstanding)}</td>
                  <td className="p-3 text-right tabular-nums text-primary-ink">{money(currency, c.unallocatedAdvances)}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(currency, c.netReceivable)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {can(actor, "finance.payments.record") && clients.length > 0 ? (
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Record client advance or receipt</h2>
            <FinanceActionForm action={recordClientAdvanceAction} submitLabel="Record receipt" successMessage="Client receipt recorded.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Client *
                  <select name="clientId" required className={inputClass}>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Deposit account
                  <select name="accountId" className={inputClass}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Apply to open invoice (optional)
                  <select name="invoiceId" defaultValue="" className={inputClass}>
                    <option value="">Hold as unallocated advance</option>
                    {aging.invoices.map((i) => (
                      <option key={i.invoiceId} value={i.invoiceId}>
                        {i.invoiceNumber} · {i.clientName} (Due {i.outstanding})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Allocated portion (if partial)
                  <input name="allocatedAmount" placeholder="Leave blank for full / none" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Total receipt amount *
                  <input name="amount" required placeholder="25000.00" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Date *
                  <input type="date" name="paymentDate" required defaultValue={today} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Method
                  <select name="method" defaultValue="bank_transfer" className={inputClass}>
                    <option value="bank_transfer">Bank transfer</option>
                    <option value="upi">UPI</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Reference
                  <input name="reference" placeholder="UTR / Ref" className={inputClass} />
                </label>
              </div>
              <input type="hidden" name="status" value={can(actor, "finance.payments.confirm") ? "confirmed" : "pending"} />
            </FinanceActionForm>
          </section>
        ) : null}

        {can(actor, "finance.refunds.record") && clients.length > 0 ? (
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Record client refund</h2>
            <FinanceActionForm action={recordClientRefundAction} submitLabel="Record client refund" successMessage="Client refund recorded.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Client *
                  <select name="clientId" required className={inputClass}>
                    {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Source advance (optional)
                  <select name="paymentId" defaultValue="" className={inputClass}>
                    <option value="">General client refund</option>
                    {advances.map((a) => (
                      <option key={a.id} value={a.id}>{a.clientName} · {a.reference ?? a.paymentDate} (Unalloc {a.unallocatedAmount})</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Account *
                  <select name="accountId" className={inputClass}>
                    {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Refund amount *
                  <input name="amount" required placeholder="5000.00" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Refund date *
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
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Reason *
                  <input name="reason" required placeholder="Excess deposit return" className={inputClass} />
                </label>
              </div>
              <input type="hidden" name="status" value={can(actor, "finance.refunds.confirm") ? "confirmed" : "pending"} />
            </FinanceActionForm>
          </section>
        ) : null}
      </div>

      {advances.length > 0 ? (
        <section aria-label="Unallocated client advances" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
          <div className="border-b border-border px-4 py-3">
            <h2 className="m-0 text-base font-semibold">Open client advances available to allocate</h2>
          </div>
          <table className="w-full min-w-[680px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Client</th>
                <th className="p-3">Date</th>
                <th className="p-3">Ref</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-right">Unallocated</th>
                <th className="p-3">Allocate to invoice</th>
              </tr>
            </thead>
            <tbody>
              {advances.map((adv) => {
                const clientInvoices = aging.invoices.filter((i) => i.clientId === adv.clientId);
                return (
                  <tr key={adv.id} className="border-t border-border">
                    <td className="p-3 font-medium">{adv.clientName}</td>
                    <td className="p-3">{adv.paymentDate}</td>
                    <td className="p-3">{adv.reference ?? "—"}</td>
                    <td className="p-3 text-right tabular-nums">{money(adv.currency, adv.amount)}</td>
                    <td className="p-3 text-right font-semibold tabular-nums text-primary-ink">{money(adv.currency, adv.unallocatedAmount)}</td>
                    <td className="p-3">
                      {can(actor, "finance.payments.record") && clientInvoices.length > 0 ? (
                        <FinanceActionForm action={allocateAdvanceAction} submitLabel="Allocate" className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="paymentId" value={adv.id} />
                          <select name="invoiceId" required className={cn(inputClass, "h-8 w-52 text-xs")}>
                            {clientInvoices.map((inv) => (
                              <option key={inv.invoiceId} value={inv.invoiceId}>{inv.invoiceNumber} (Due {inv.outstanding})</option>
                            ))}
                          </select>
                          <input name="amount" required defaultValue={adv.unallocatedAmount} className={cn(inputClass, "h-8 w-28 text-xs")} />
                        </FinanceActionForm>
                      ) : (
                        <span className="text-xs text-muted">No open invoices for client</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : null}

      {refunds.length > 0 ? (
        <section aria-label="Client refunds" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
          <div className="border-b border-border px-4 py-3">
            <h2 className="m-0 text-base font-semibold">Client refunds</h2>
          </div>
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Date</th>
                <th className="p-3">Client</th>
                <th className="p-3">Account</th>
                <th className="p-3">Reason</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Status</th>
                <th className="p-3">Action</th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((rf) => (
                <tr key={rf.id} className="border-t border-border">
                  <td className="p-3">{rf.refundDate}</td>
                  <td className="p-3">{rf.clientName}</td>
                  <td className="p-3">{rf.accountName}</td>
                  <td className="p-3">{rf.reason}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(currency, rf.amount)}</td>
                  <td className="p-3"><StatusBadge status={rf.status} /></td>
                  <td className="p-3">
                    {rf.status === "pending" && can(actor, "finance.refunds.confirm") ? (
                      <FinanceActionForm action={confirmRefundAction} submitLabel="Confirm" variant="secondary" className="inline-flex">
                        <input type="hidden" name="refundId" value={rf.id} />
                      </FinanceActionForm>
                    ) : rf.status === "confirmed" && can(actor, "finance.refunds.reverse") ? (
                      <FinanceActionForm action={reverseRefundAction} submitLabel="Reverse" variant="danger" className="flex items-center gap-2">
                        <input type="hidden" name="refundId" value={rf.id} />
                        <input name="reason" required placeholder="Reason" className={cn(inputClass, "h-8 w-32 text-xs")} />
                      </FinanceActionForm>
                    ) : (
                      <span className="text-xs text-muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </div>
  );
}
