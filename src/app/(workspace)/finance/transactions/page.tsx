import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoForm } from "@/components/ui/auto-form";
import { ControlPanel } from "@/components/ui/odoo";
import { Pager } from "@/components/ui/pager";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { parsePage } from "@/lib/pagination";
import { can } from "@/lib/permissions";
import { listAccountTransactions, listFinancialAccounts } from "@/modules/finance";
import { FinanceSubnav } from "../_components/finance-subnav";
import { money } from "../../invoices/_components/finance-ui";

export const metadata = { title: "Transactions · Finance" };

const CATEGORIES = [
  "invoice_receipt",
  "client_advance",
  "expense_payment",
  "partner_reimbursement",
  "employee_payment",
  "client_refund",
  "payee_refund",
  "transfer_in",
  "transfer_out",
  "opening_balance",
  "adjustment",
] as const;

const nice = (v: string) => v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    page?: string;
    dateFrom?: string;
    dateTo?: string;
    accountId?: string;
    direction?: string;
    category?: string;
    status?: string;
    reconciled?: string;
    search?: string;
  }>;
}) {
  const actor = await requireActor();
  if (!can(actor, "finance.transactions.read") && !can(actor, "finance.accounts.read") && !can(actor, "finance.reports.read")) {
    notFound();
  }

  const sp = await searchParams;
  const page = parsePage(sp.page);
  const pageSize = 50;

  const [accounts, register] = await Promise.all([
    listFinancialAccounts(actor, { includeInactive: true }).catch(() => []),
    listAccountTransactions(actor, {
      page,
      pageSize,
      dateFrom: sp.dateFrom || undefined,
      dateTo: sp.dateTo || undefined,
      accountId: sp.accountId || undefined,
      direction: (sp.direction === "inflow" || sp.direction === "outflow") ? sp.direction : undefined,
      category: (CATEGORIES as readonly string[]).includes(sp.category ?? "") ? (sp.category as (typeof CATEGORIES)[number]) : undefined,
      status: (sp.status === "posted" || sp.status === "reversed") ? sp.status : undefined,
      reconciled: (sp.reconciled === "reconciled" || sp.reconciled === "unreconciled") ? sp.reconciled : "all",
      search: sp.search || undefined,
    }),
  ]);

  const filtered = Boolean(sp.dateFrom || sp.dateTo || sp.accountId || sp.direction || sp.category || sp.status || (sp.reconciled && sp.reconciled !== "all") || sp.search);
  const currency = accounts[0]?.currency ?? "INR";
  const pages = Math.max(1, Math.ceil(register.total / pageSize));

  const exportParams = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v && k !== "page") exportParams.set(k, v);
  }
  const pageUrl = (targetPage: number) => {
    const qs = new URLSearchParams(exportParams);
    qs.set("page", String(targetPage));
    return `/finance/transactions?${qs.toString()}`;
  };

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Transaction register" }]}
        description="Unified chronological register of every inflow, outflow, transfer, reimbursement, refund, and payout."
        actions={
          can(actor, "finance.reports.export") ? (
            <a href={`/finance/transactions/export?${exportParams.toString()}`} className={buttonClass("secondary")}>
              Export CSV
            </a>
          ) : null
        }
      />

      <FinanceSubnav actor={actor} current="transactions" />

      <section aria-label="Register totals" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <div className="text-xs text-muted">Filtered inflows</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-success">{money(currency, register.totals.inflowTotal)}</div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <div className="text-xs text-muted">Filtered outflows</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-danger">{money(currency, register.totals.outflowTotal)}</div>
        </div>
        <div className="rounded-lg border border-border bg-surface px-4 py-3">
          <div className="text-xs text-muted">Net cash flow</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-foreground">{money(currency, register.totals.netCashFlow)}</div>
        </div>
      </section>

      <AutoForm className="flex flex-wrap items-center gap-2" label="Filter transactions">
        <input key={`q-${sp.search ?? ""}`} type="search" name="search" defaultValue={sp.search ?? ""} placeholder="Code, description, ref, party…" className={cn(inputClass, "h-9 w-full sm:w-52")} />
        <select key={`acc-${sp.accountId ?? ""}`} name="accountId" defaultValue={sp.accountId ?? ""} className={cn(inputClass, "h-9 w-full sm:w-44")} aria-label="Account">
          <option value="">All accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}</option>
          ))}
        </select>
        <select key={`dir-${sp.direction ?? ""}`} name="direction" defaultValue={sp.direction ?? ""} className={cn(inputClass, "h-9 w-full sm:w-32")} aria-label="Direction">
          <option value="">All directions</option>
          <option value="inflow">Inflow</option>
          <option value="outflow">Outflow</option>
        </select>
        <select key={`cat-${sp.category ?? ""}`} name="category" defaultValue={sp.category ?? ""} className={cn(inputClass, "h-9 w-full sm:w-44")} aria-label="Category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>{nice(c)}</option>
          ))}
        </select>
        <select key={`rec-${sp.reconciled ?? ""}`} name="reconciled" defaultValue={sp.reconciled ?? "all"} className={cn(inputClass, "h-9 w-full sm:w-36")} aria-label="Reconciliation">
          <option value="all">All reconciliation</option>
          <option value="reconciled">Reconciled</option>
          <option value="unreconciled">Unreconciled</option>
        </select>
        <input key={`df-${sp.dateFrom ?? ""}`} type="date" name="dateFrom" defaultValue={sp.dateFrom ?? ""} className={cn(inputClass, "h-9 w-auto")} aria-label="From date" />
        <input key={`dt-${sp.dateTo ?? ""}`} type="date" name="dateTo" defaultValue={sp.dateTo ?? ""} className={cn(inputClass, "h-9 w-auto")} aria-label="To date" />
        {filtered ? <Link href="/finance/transactions" className="text-[13px] font-medium text-primary-ink hover:underline">Clear</Link> : null}
      </AutoForm>

      <section aria-label="Transaction list" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        {register.rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-muted">{filtered ? "No transactions match these filters." : "No posted account movements yet."}</p>
        ) : (
          <table className="w-full min-w-[780px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3 font-medium">Code</th>
                <th className="p-3 font-medium">Date</th>
                <th className="p-3 font-medium">Account</th>
                <th className="p-3 font-medium">Category</th>
                <th className="p-3 font-medium">Counterparty / Project</th>
                <th className="p-3 font-medium">Description</th>
                <th className="p-3 text-right font-medium">Amount</th>
                <th className="p-3 font-medium">Status</th>
                <th className="p-3 font-medium">Recon</th>
              </tr>
            </thead>
            <tbody>
              {register.rows.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="whitespace-nowrap p-3 font-mono text-xs text-foreground">{r.transactionCode}</td>
                  <td className="whitespace-nowrap p-3 text-body">{r.transactionDate}</td>
                  <td className="p-3 text-body">{r.accountName}</td>
                  <td className="whitespace-nowrap p-3 text-xs text-muted">{nice(r.category)}</td>
                  <td className="p-3 text-body">
                    {r.counterpartyName ?? r.clientName ?? r.payeeName ?? r.employeeName ?? "—"}
                    {r.projectName ? <span className="block text-xs text-muted">{r.projectName}</span> : null}
                  </td>
                  <td className="p-3 text-body">
                    {r.description}
                    {r.reference ? <span className="block text-xs text-muted">Ref: {r.reference}</span> : null}
                  </td>
                  <td className={cn("whitespace-nowrap p-3 text-right font-semibold tabular-nums", r.direction === "inflow" ? "text-success" : "text-danger")}>
                    {r.direction === "inflow" ? "+" : "-"}
                    {money(r.currency, r.amount)}
                  </td>
                  <td className="p-3"><StatusBadge status={r.status} /></td>
                  <td className="whitespace-nowrap p-3 text-xs text-muted">{r.isReconciled ? "Matched" : "Open"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <Pager
        page={page}
        pages={pages}
        prevHref={page > 1 ? pageUrl(page - 1) : undefined}
        nextHref={page < pages ? pageUrl(page + 1) : undefined}
      />
    </div>
  );
}
