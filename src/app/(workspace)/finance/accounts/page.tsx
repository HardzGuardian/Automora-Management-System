import Link from "next/link";
import { notFound } from "next/navigation";
import { ControlPanel } from "@/components/ui/odoo";
import { StatusBadge } from "@/components/ui/status-badge";
import { cardClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { listAccountTransfers, listFinancialAccounts } from "@/modules/finance";
import { FinanceActionForm } from "../_components/finance-action-form";
import { FinanceSubnav } from "../_components/finance-subnav";
import { money } from "../../invoices/_components/finance-ui";
import {
  createAccountAction,
  createTransferAction,
  reverseTransferAction,
  toggleAccountActiveAction,
} from "./actions";

export const metadata = { title: "Accounts & Reconciliation · Finance" };

const TYPE_LABEL: Record<string, string> = {
  bank: "Bank account",
  cash: "Cash in hand",
  upi_wallet: "UPI wallet",
  credit_card: "Credit card",
  petty_cash: "Petty cash",
  other: "Other",
};

export default async function AccountsPage() {
  const actor = await requireActor();
  if (!can(actor, "finance.accounts.read") && !can(actor, "finance.accounts.manage") && !can(actor, "finance.transfers.record") && !can(actor, "finance.reconcile.manage")) {
    notFound();
  }

  const [accounts, transfers] = await Promise.all([
    listFinancialAccounts(actor, { includeInactive: true }),
    listAccountTransfers(actor).catch(() => []),
  ]);
  const activeAccounts = accounts.filter((a) => a.isActive);
  const today = todayInTz(actor.timezone);

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Accounts & reconciliation" }]}
        description="Company bank, cash, and wallet accounts, internal transfers, and statement reconciliation."
      />

      <FinanceSubnav actor={actor} current="accounts" />

      <section aria-label="Financial accounts" className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {accounts.map((acc) => (
          <div key={acc.id} className={cn(cardClass, "flex flex-col justify-between gap-3")}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <Link href={`/finance/accounts/${acc.id}`} className="text-base font-semibold text-foreground hover:text-primary-ink">
                  {acc.name}
                </Link>
                <p className="text-xs text-muted">
                  {TYPE_LABEL[acc.type] ?? acc.type}
                  {acc.accountNumberLast4 ? ` · •••• ${acc.accountNumberLast4}` : ""}
                  {acc.isDefault ? " · Default" : ""}
                </p>
              </div>
              <StatusBadge status={acc.isActive ? "Active" : "Inactive"} />
            </div>

            <div className="text-2xl font-semibold tabular-nums text-foreground">
              {money(acc.currency, acc.currentBalance)}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-xs text-muted">
              <span>Unreconciled: {acc.unreconciledCount}</span>
              <div className="flex items-center gap-3">
                <Link href={`/finance/accounts/${acc.id}`} className="font-medium text-primary-ink hover:underline">
                  Ledger & reconcile →
                </Link>
                {can(actor, "finance.accounts.manage") && !acc.isDefault ? (
                  <FinanceActionForm
                    action={toggleAccountActiveAction}
                    submitLabel={acc.isActive ? "Deactivate" : "Reactivate"}
                    variant="secondary"
                    resetOnSuccess={false}
                    className="inline-flex items-center gap-2"
                  >
                    <input type="hidden" name="accountId" value={acc.id} />
                    <input type="hidden" name="nextActive" value={String(!acc.isActive)} />
                  </FinanceActionForm>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {can(actor, "finance.accounts.manage") ? (
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Add company account</h2>
            <FinanceActionForm action={createAccountAction} submitLabel="Create account" successMessage="Account created.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Account name *
                  <input name="name" required placeholder="e.g. HDFC Current Account" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Account type
                  <select name="type" defaultValue="bank" className={inputClass}>
                    <option value="bank">Bank account</option>
                    <option value="cash">Cash in hand</option>
                    <option value="upi_wallet">UPI wallet</option>
                    <option value="credit_card">Credit card</option>
                    <option value="petty_cash">Petty cash</option>
                    <option value="other">Other</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Opening balance
                  <input name="openingBalance" defaultValue="0" placeholder="0.00" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Institution / Bank
                  <input name="institutionName" placeholder="Optional" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Last 4 digits
                  <input name="accountNumberLast4" maxLength={4} placeholder="1234" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  UPI ID
                  <input name="upiId" placeholder="Optional" className={inputClass} />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-body">
                <input type="checkbox" name="isDefault" />
                Set as default account for receipts & payments
              </label>
            </FinanceActionForm>
          </section>
        ) : null}

        {can(actor, "finance.transfers.record") && activeAccounts.length >= 2 ? (
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Transfer between accounts</h2>
            <p className="text-xs text-muted">Moves cash internally without changing revenue or operating expenses.</p>
            <FinanceActionForm action={createTransferAction} submitLabel="Record transfer" successMessage="Internal transfer recorded.">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  From account *
                  <select name="fromAccountId" required defaultValue={activeAccounts[0]?.id} className={inputClass}>
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name} ({money(a.currency, a.currentBalance)})</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  To account *
                  <select name="toAccountId" required defaultValue={activeAccounts[1]?.id} className={inputClass}>
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.name} ({money(a.currency, a.currentBalance)})</option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Amount *
                  <input name="amount" required placeholder="5000.00" className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Transfer date *
                  <input type="date" name="transferDate" required defaultValue={today} className={inputClass} />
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
                  Reference / UTR
                  <input name="reference" placeholder="Optional" className={inputClass} />
                </label>
              </div>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Notes
                <input name="notes" placeholder="Reason for transfer" className={inputClass} />
              </label>
            </FinanceActionForm>
          </section>
        ) : null}
      </div>

      <section aria-label="Account transfer history" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Recent internal transfers</h2>
        </div>
        {transfers.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No internal transfers recorded yet.</p>
        ) : (
          <table className="w-full min-w-[680px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3 font-medium">Code</th>
                <th className="p-3 font-medium">Date</th>
                <th className="p-3 font-medium">From</th>
                <th className="p-3 font-medium">To</th>
                <th className="p-3 text-right font-medium">Amount</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {transfers.map((t) => (
                <tr key={t.id} className="border-t border-border">
                  <td className="p-3 font-mono text-xs">{t.transferCode}</td>
                  <td className="p-3">{t.transferDate}</td>
                  <td className="p-3">{t.fromAccountName}</td>
                  <td className="p-3">{t.toAccountName}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{t.amount}</td>
                  <td className="p-3"><StatusBadge status={t.status} /></td>
                  <td className="p-3">
                    {t.status === "completed" && can(actor, "finance.transfers.reverse") ? (
                      <FinanceActionForm action={reverseTransferAction} submitLabel="Reverse" variant="danger" className="flex items-center gap-2">
                        <input type="hidden" name="transferId" value={t.id} />
                        <input name="reason" required placeholder="Reason" className={cn(inputClass, "h-8 w-36 text-xs")} />
                      </FinanceActionForm>
                    ) : (
                      <span className="text-xs text-muted">{t.reverseReason ?? "—"}</span>
                    )}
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
