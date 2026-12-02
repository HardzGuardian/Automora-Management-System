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
  getFinancialAccountDetail,
  getReconciliationDetail,
  listAccountReconciliations,
} from "@/modules/finance";
import { FinanceActionForm } from "../../_components/finance-action-form";
import { FinanceSubnav } from "../../_components/finance-subnav";
import { money } from "../../../invoices/_components/finance-ui";
import {
  completeReconciliationAction,
  importReconciliationCsvAction,
  matchReconciliationLineAction,
  startReconciliationAction,
  updateAccountMetadataAction,
} from "../actions";

export const metadata = { title: "Account Detail & Reconciliation · Finance" };

export default async function AccountDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ recId?: string }>;
}) {
  const actor = await requireActor();
  if (!can(actor, "finance.accounts.read") && !can(actor, "finance.reconcile.manage")) notFound();
  const { id } = await params;
  const sp = await searchParams;

  const [{ account, recentTransactions }, reconciliations] = await Promise.all([
    getFinancialAccountDetail(actor, id),
    listAccountReconciliations(actor, id).catch(() => []),
  ]);

  const activeRecId = sp.recId || reconciliations[0]?.id;
  const recDetail = activeRecId ? await getReconciliationDetail(actor, activeRecId).catch(() => null) : null;
  const today = todayInTz(actor.timezone);
  const canRecon = can(actor, "finance.reconcile.manage");

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Accounts", href: "/finance/accounts" }, { label: account.name }]}
        description={`Opening balance ${money(account.currency, account.openingBalance)} · Current balance ${money(account.currency, account.currentBalance)}`}
      />

      <FinanceSubnav actor={actor} current="accounts" />

      <section className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div className={cardClass}>
          <div className="text-xs text-muted">Current book balance</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{money(account.currency, account.currentBalance)}</div>
        </div>
        <div className={cardClass}>
          <div className="text-xs text-muted">Opening balance</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">{money(account.currency, account.openingBalance)}</div>
        </div>
        <div className={cardClass}>
          <div className="text-xs text-muted">Posted inflows</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-success">{money(account.currency, account.inflowTotal)}</div>
        </div>
        <div className={cardClass}>
          <div className="text-xs text-muted">Posted outflows</div>
          <div className="mt-1 text-xl font-semibold tabular-nums text-danger">{money(account.currency, account.outflowTotal)}</div>
        </div>
      </section>

      {can(actor, "finance.accounts.manage") ? (
        <details className={cn(cardClass, "flex flex-col gap-3")}>
          <summary className="cursor-pointer text-sm font-semibold text-foreground">Edit account details</summary>
          <FinanceActionForm action={updateAccountMetadataAction} submitLabel="Save account" successMessage="Account details updated." className="mt-3 flex flex-col gap-3">
            <input type="hidden" name="accountId" value={account.id} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Account name *
                <input name="name" required defaultValue={account.name} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Account code
                <input name="code" defaultValue={account.code ?? ""} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Type
                <select name="type" defaultValue={account.type} className={inputClass}>
                  <option value="bank">Bank account</option>
                  <option value="upi_wallet">UPI / Wallet</option>
                  <option value="cash">Cash</option>
                  <option value="petty_cash">Petty cash</option>
                  <option value="credit_card">Credit card</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Bank / Institution
                <input name="institutionName" defaultValue={account.institutionName ?? ""} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Last 4 digits
                <input name="accountNumberLast4" maxLength={4} defaultValue={account.accountNumberLast4 ?? ""} className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                UPI ID
                <input name="upiId" defaultValue={account.upiId ?? ""} className={inputClass} />
              </label>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-muted">
              <input type="checkbox" name="isDefault" defaultChecked={account.isDefault} />
              Default company account
            </label>
          </FinanceActionForm>
        </details>
      ) : null}

      {canRecon ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <section className={cn(cardClass, "flex flex-col gap-3")}>
            <h2 className="m-0 text-base font-semibold">Start bank statement reconciliation</h2>
            <FinanceActionForm action={startReconciliationAction} submitLabel="Start session" successMessage="Reconciliation session started.">
              <input type="hidden" name="accountId" value={account.id} />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Statement start *
                  <input type="date" name="statementStartDate" required defaultValue={`${today.slice(0, 7)}-01`} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Statement end *
                  <input type="date" name="statementEndDate" required defaultValue={today} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Statement opening balance *
                  <input name="statementOpeningBalance" required defaultValue={account.openingBalance} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                  Statement closing balance *
                  <input name="statementClosingBalance" required defaultValue={account.currentBalance} className={inputClass} />
                </label>
              </div>
            </FinanceActionForm>
          </section>

          {recDetail && recDetail.reconciliation.status === "in_progress" ? (
            <section className={cn(cardClass, "flex flex-col gap-3")}>
              <h2 className="m-0 text-base font-semibold">Import statement CSV</h2>
              <FinanceActionForm action={importReconciliationCsvAction} submitLabel="Import CSV lines" successMessage="Statement lines imported & auto-matched.">
                <input type="hidden" name="reconciliationId" value={recDetail.reconciliation.id} />
                <input type="hidden" name="accountId" value={account.id} />
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    Date column
                    <input name="dateColumn" defaultValue="Date" className={inputClass} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    Description column
                    <input name="descriptionColumn" defaultValue="Description" className={inputClass} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    Reference column
                    <input name="referenceColumn" defaultValue="Reference" className={inputClass} />
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    Amount mode
                    <select name="amountMode" defaultValue="signed" className={inputClass}>
                      <option value="signed">Signed amount</option>
                      <option value="split_debit_credit">Debit / Credit columns</option>
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs text-muted">
                    Amount column
                    <input name="amountColumn" defaultValue="Amount" className={inputClass} />
                  </label>
                </div>
                <label className="flex flex-col gap-1 text-xs text-muted">
                  Upload CSV file or paste CSV rows
                  <input type="file" name="csvFile" accept=".csv,text/csv" className="text-xs" />
                </label>
                <textarea name="csvText" rows={3} placeholder="Date,Description,Reference,Amount" className={cn(inputClass, "h-auto py-2 font-mono text-xs")} />
              </FinanceActionForm>
            </section>
          ) : null}
        </div>
      ) : null}

      {reconciliations.length > 0 ? (
        <section className={cn(cardClass, "flex flex-col gap-3 min-w-0")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-base font-semibold">Reconciliation sessions</h2>
            <div className="flex flex-wrap gap-2">
              {reconciliations.map((r) => (
                <Link
                  key={r.id}
                  href={`/finance/accounts/${account.id}?recId=${r.id}`}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs",
                    r.id === recDetail?.reconciliation.id ? "border-primary bg-primary text-white" : "border-border bg-background",
                  )}
                >
                  {r.statementStartDate} → {r.statementEndDate} ({r.status.replace(/_/g, " ")})
                </Link>
              ))}
            </div>
          </div>

          {recDetail ? (
            <div className="flex flex-col gap-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-background p-3 text-xs">
                <span>Statement Closing: <strong>{money(account.currency, recDetail.reconciliation.statementClosingBalance)}</strong></span>
                <span>Matched Net: <strong>{money(account.currency, recDetail.reconciliation.matchedTotal)}</strong></span>
                <span>Unreconciled Difference: <strong>{money(account.currency, recDetail.reconciliation.unreconciledDifference)}</strong></span>
                <StatusBadge status={recDetail.reconciliation.status} />
              </div>

              {recDetail.lines.length > 0 ? (
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[680px] border-collapse text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted">
                        <th className="p-2.5">Date</th>
                        <th className="p-2.5">Description</th>
                        <th className="p-2.5">Dir</th>
                        <th className="p-2.5 text-right">Amount</th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5">Match book transaction</th>
                      </tr>
                    </thead>
                    <tbody>
                      {recDetail.lines.map((line) => (
                        <tr key={line.id} className="border-t border-border">
                          <td className="p-2.5 text-xs">{line.lineDate}</td>
                          <td className="p-2.5 text-xs">{line.description}{line.reference ? ` (${line.reference})` : ""}</td>
                          <td className="p-2.5 text-xs">{line.direction}</td>
                          <td className="p-2.5 text-right font-semibold tabular-nums">{money(account.currency, line.amount)}</td>
                          <td className="p-2.5"><StatusBadge status={line.matchStatus} /></td>
                          <td className="p-2.5">
                            {canRecon && recDetail.reconciliation.status === "in_progress" ? (
                              <FinanceActionForm action={matchReconciliationLineAction} submitLabel="Update" variant="secondary" className="flex flex-wrap items-center gap-2">
                                <input type="hidden" name="accountId" value={account.id} />
                                <input type="hidden" name="reconciliationId" value={recDetail.reconciliation.id} />
                                <input type="hidden" name="lineId" value={line.id} />
                                <select name="matchedTransactionId" defaultValue={line.matchedTransactionId ?? ""} className={cn(inputClass, "h-8 w-52 text-xs")}>
                                  <option value="">Unmatched / Exclude</option>
                                  {recDetail.candidateTransactions.map((ct) => (
                                    <option key={ct.id} value={ct.id}>
                                      {ct.transactionCode} · {ct.transactionDate} · {ct.amount} ({ct.direction})
                                    </option>
                                  ))}
                                </select>
                                <select name="matchStatus" defaultValue={line.matchStatus} className={cn(inputClass, "h-8 w-28 text-xs")}>
                                  <option value="matched">Match</option>
                                  <option value="unmatched">Unmatch</option>
                                  <option value="excluded">Exclude</option>
                                </select>
                              </FinanceActionForm>
                            ) : (
                              <span className="text-xs text-muted">{line.matchedTransactionId ? "Matched" : "—"}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-muted">Import statement CSV lines above to match against book transactions.</p>
              )}

              {canRecon && recDetail.reconciliation.status === "in_progress" ? (
                <FinanceActionForm action={completeReconciliationAction} submitLabel="Complete reconciliation" successMessage="Reconciliation completed.">
                  <input type="hidden" name="accountId" value={account.id} />
                  <input type="hidden" name="reconciliationId" value={recDetail.reconciliation.id} />
                  <input name="notes" placeholder="Closing note (required if unreconciled difference ≠ 0)" className={inputClass} />
                </FinanceActionForm>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      <section aria-label="Account recent transactions" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Recent ledger movements</h2>
        </div>
        {recentTransactions.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No movements recorded on this account yet.</p>
        ) : (
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Code</th>
                <th className="p-3">Date</th>
                <th className="p-3">Category</th>
                <th className="p-3">Description</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Recon</th>
              </tr>
            </thead>
            <tbody>
              {recentTransactions.map((t) => (
                <tr key={t.id} className="border-t border-border">
                  <td className="p-3 font-mono text-xs">{t.transactionCode}</td>
                  <td className="p-3">{t.transactionDate}</td>
                  <td className="p-3 text-xs text-muted">{t.category.replace(/_/g, " ")}</td>
                  <td className="p-3">{t.description}</td>
                  <td className={cn("p-3 text-right font-semibold tabular-nums", t.direction === "inflow" ? "text-success" : "text-danger")}>
                    {t.direction === "inflow" ? "+" : "-"}{money(t.currency, t.amount)}
                  </td>
                  <td className="p-3 text-xs text-muted">{t.isReconciled ? "Matched" : "Open"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
