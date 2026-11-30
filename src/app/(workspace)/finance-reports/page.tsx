import Link from "next/link";
import { notFound } from "next/navigation";
import { RangeFilter } from "@/components/dashboard/range-filter";
import { PageHeader } from "@/components/ui/page-header";
import { Pager } from "@/components/ui/pager";
import { parsePage } from "@/lib/pagination";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { buttonClass } from "@/components/ui/styles";
import { cn } from "@/lib/cn";
import { requireActor } from "@/lib/auth/require-actor";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import {
  getAccountMovementReport,
  getCashMovementReport,
  getClientFinanceSummaryReport,
  getEmployeePaymentRegisterReport,
  getExpenseRegisterReport,
  getFinanceReportSummary,
  getMonthlyFinanceSummaryReport,
  getPartnerSpendingReport,
  getPayeeHistoryReport,
  getProjectFinanceOverview,
  getReceivablesAging,
  getReceivablesReport,
  getServiceRevenueReport,
  listAccountTransactions,
} from "@/modules/finance";
import { FinanceSubnav } from "../finance/_components/finance-subnav";
import { resolveRange, RANGE_PRESETS, type RangePreset } from "@/modules/reports";
import { TableShell, tdClass, tdNumClass, thClass, thNumClass } from "../invoices/_components/finance-ui";

export const metadata = { title: "Finance reports" };

type Money = { currency: string; amount: string };
const NUMERIC_HEADS = new Set([
  "Total",
  "Received",
  "Outstanding",
  "Paid out",
  "Net",
  "Paid",
  "Budget",
  "Invoiced",
  "Not due",
  "1–30d",
  "31–60d",
  "61–90d",
  "90+d",
  "Advances",
  "Net receivable",
  "Refunded",
  "Invoiced net",
  "Tax",
  "Invoiced gross",
  "Collected",
  "Spent",
  "Approved",
  "Reimbursed",
  "Unpaid",
  "Opening",
  "Inflows",
  "Outflows",
  "Closing",
  "Expenses",
  "Billed",
  "Amount",
  "Gross",
  "Ded / Adv",
]);
const BASE_TABS: Record<string, string> = {
  receivables: "Receivables",
  "receivables-aging": "Aging & advances",
  "cash-movement": "Cash movement",
  "expense-register": "Expense register",
  "project-finance": "Projects",
  "client-summary": "Client summary",
  "service-revenue": "Service revenue",
  "partner-spending": "Partner spending",
  "account-movement": "Account movement",
  "monthly-summary": "Month-wise summary",
  "payee-history": "Payee history",
  transactions: "Transaction register",
};
const PAGE_SIZE = 50;

/** One line per currency: currencies are never added together. */
function MoneyLines({ rows }: { rows: Money[] }) {
  if (rows.length === 0) return <span className="text-muted">—</span>;
  return (
    <>
      {rows.map((r) => (
        <span key={r.currency} className="block">
          {r.currency} {r.amount}
        </span>
      ))}
    </>
  );
}

function Stat({ label, basis, rows }: { label: string; basis: string; rows: Money[] }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="m-0 text-lg font-semibold tabular-nums">
        <MoneyLines rows={rows} />
      </dd>
      <dd className="m-0 text-xs text-muted">{basis}</dd>
    </div>
  );
}

export default async function FinanceReportsPage({ searchParams }: { searchParams: Promise<{ preset?: string; from?: string; to?: string; tab?: string; page?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "finance.reports.read")) notFound();
  const sp = await searchParams;
  const canEmployee = can(actor, "finance.employee_payments.read");
  const TAB_LABEL: Record<string, string> = canEmployee
    ? { ...BASE_TABS, "employee-payments": "Employee payments" }
    : BASE_TABS;
  const preset: RangePreset = (RANGE_PRESETS as readonly string[]).includes(sp.preset ?? "") ? (sp.preset as RangePreset) : "month";
  const page = parsePage(sp.page);
  const tab = Object.prototype.hasOwnProperty.call(TAB_LABEL, sp.tab ?? "") ? (sp.tab as string) : "receivables";

  let range;
  let rangeError: string | undefined;
  try {
    range = resolveRange(preset, actor.timezone, new Date(), { from: sp.from, to: sp.to });
  } catch (e) {
    rangeError = e instanceof Error ? e.message : "Invalid range";
    range = resolveRange("month", actor.timezone);
  }
  const input = { fromDate: range.from, toDate: range.to };

  let summary;
  let table: { head: string[]; rows: (string | number | null)[][]; total: number } | null = null;
  let failure: string | undefined;
  try {
    summary = await getFinanceReportSummary(actor, input);
    if (tab === "receivables") {
      const r = await getReceivablesReport(actor, { ...input, page, pageSize: PAGE_SIZE });
      table = {
        head: ["Invoice", "Client", "Issued", "Due", "Total", "Received", "Outstanding", "Status"],
        total: r.total,
        rows: r.rows.map((x) => [x.invoiceNumber, x.clientName, x.issueDate, x.dueDate, `${x.currency} ${x.total}`, `${x.currency} ${x.confirmedReceipts}`, `${x.currency} ${x.outstanding}`, x.status.replace(/_/g, " ")]),
      };
    } else if (tab === "cash-movement") {
      const r = await getCashMovementReport(actor, { ...input, page, pageSize: PAGE_SIZE });
      table = {
        head: ["Date", "Currency", "Received", "Paid out", "Net"],
        total: r.total,
        rows: r.rows.map((x) => [x.date, x.currency, x.confirmedReceipts, x.confirmedExpensePayments, x.netCashMovement]),
      };
    } else if (tab === "project-finance") {
      const r = await getProjectFinanceOverview(actor, { page, pageSize: PAGE_SIZE });
      table = {
        head: ["Project", "Status", "Currency", "Budget", "Invoiced", "Received", "Paid out", "Net"],
        total: r.total,
        rows: r.rows.map((x) => [`${x.projectCode} ${x.projectName}`, x.status, x.currency, x.budget, x.invoiced, x.confirmedReceipts, x.confirmedExpensePayments, x.netCashMovement]),
      };
    } else if (tab === "receivables-aging") {
      const r = await getReceivablesAging(actor, range.to);
      table = {
        head: ["Client", "Not due", "1–30d", "31–60d", "61–90d", "90+d", "Total", "Advances", "Net receivable"],
        total: r.clients.length,
        rows: r.clients.map((x) => [x.clientName, x.notDue, x.days1To30, x.days31To60, x.days61To90, x.days90Plus, x.totalOutstanding, x.unallocatedAdvances, x.netReceivable]),
      };
    } else if (tab === "client-summary") {
      const r = await getClientFinanceSummaryReport(actor, input);
      table = {
        head: ["Client", "Invoices", "Invoiced", "Received", "Refunded", "Advances", "Outstanding"],
        total: r.length,
        rows: r.map((x) => [x.clientName, x.invoiceCount, x.totalInvoiced, x.totalReceived, x.totalRefunded, x.unallocatedAdvances, x.outstandingReceivables]),
      };
    } else if (tab === "service-revenue") {
      const r = await getServiceRevenueReport(actor, input);
      table = {
        head: ["Service", "Lines", "Invoiced net", "Tax", "Invoiced gross", "Collected"],
        total: r.length,
        rows: r.map((x) => [x.serviceName, x.lineCount, x.invoicedNet, x.invoicedTax, x.invoicedGross, x.collectedReceipts]),
      };
    } else if (tab === "partner-spending") {
      const r = await getPartnerSpendingReport(actor, input);
      table = {
        head: ["Partner", "Claims", "Spent", "Approved", "Reimbursed", "Unpaid"],
        total: r.length,
        rows: r.map((x) => [x.partnerName, x.claimCount, x.totalSpent, x.approvedAmount, x.reimbursedAmount, x.outstandingReimbursement]),
      };
    } else if (tab === "account-movement") {
      const r = await getAccountMovementReport(actor, input);
      table = {
        head: ["Account", "Type", "Opening", "Inflows", "Outflows", "Net", "Closing"],
        total: r.length,
        rows: r.map((x) => [x.accountName, x.accountType, x.openingBalance, x.inflows, x.outflows, x.netMovement, x.closingBalance]),
      };
    } else if (tab === "monthly-summary") {
      const r = await getMonthlyFinanceSummaryReport(actor, input);
      table = {
        head: ["Month", "Invoiced", "Expenses", "Inflows", "Outflows", "Net"],
        total: r.length,
        rows: r.map((x) => [x.month, x.invoiced, x.expensesIncurred, x.cashInflows, x.cashOutflows, x.netCashFlow]),
      };
    } else if (tab === "payee-history") {
      const r = await getPayeeHistoryReport(actor, input);
      table = {
        head: ["Payee", "Bills", "Billed", "Paid", "Outstanding"],
        total: r.length,
        rows: r.map((x) => [x.payeeName, x.expenseCount, x.totalBilled, x.totalPaid, x.outstanding]),
      };
    } else if (tab === "transactions") {
      const r = await listAccountTransactions(actor, { dateFrom: input.fromDate, dateTo: input.toDate, page, pageSize: PAGE_SIZE });
      table = {
        head: ["Code", "Date", "Account", "Category", "Description", "Amount", "Status"],
        total: r.total,
        rows: r.rows.map((x) => [x.transactionCode, x.transactionDate, x.accountName, x.category.replace(/_/g, " "), x.description, `${x.direction === "inflow" ? "+" : "-"}${x.amount}`, x.status]),
      };
    } else if (tab === "employee-payments" && canEmployee) {
      const r = await getEmployeePaymentRegisterReport(actor, input);
      table = {
        head: ["Code", "Employee", "Type", "Gross", "Ded / Adv", "Net", "Paid", "Status"],
        total: r.length,
        rows: r.map((x) => [x.paymentCode, `${x.employeeCode} ${x.employeeName}`, x.paymentType.replace(/_/g, " "), x.grossAmount, `${x.deductionAmount}/${x.advanceRecoveryAmount}`, x.netAmount, x.paidAmount, x.status.replace(/_/g, " ")]),
      };
    } else {
      const r = await getExpenseRegisterReport(actor, { ...input, page, pageSize: PAGE_SIZE });
      table = {
        head: ["Code", "Category", "Payee", "Expense date", "Total", "Paid", "Outstanding", "Status"],
        total: r.total,
        rows: r.rows.map((x) => [x.expenseCode, x.categoryName, x.payee, x.expenseDate, `${x.currency} ${x.total}`, `${x.currency} ${x.confirmedPayments}`, `${x.currency} ${x.outstanding}`, x.status.replace(/_/g, " ")]),
      };
    }
  } catch (e) {
    if (e instanceof DomainError) failure = e.message;
    else throw e;
  }

  const pageHref = (n: number) => `?${new URLSearchParams({ preset: range.preset, from: range.from, to: range.to, tab, ...(n > 1 ? { page: String(n) } : {}) }).toString()}`;
  const pages = table ? Math.max(1, Math.ceil(table.total / PAGE_SIZE)) : 1;
  const q = (extra: Record<string, string>) => new URLSearchParams({ preset: range.preset, from: range.from, to: range.to, ...extra }).toString();
  const canExport = can(actor, "finance.reports.export");
  const exportQuery = (format: string) => `/api/exports/finance-${tab}?${new URLSearchParams({ fromDate: range.from, toDate: range.to, format })}`;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Finance reports"
        description={`Period ${range.from} – ${range.to}. Currencies are never added together.`}
        actions={
          canExport ? (
            <>
              <a href={exportQuery("csv")} className={buttonClass("secondary")}>
                Export CSV
              </a>
              <a href={exportQuery("xlsx")} className={buttonClass("secondary")}>
                Export XLSX
              </a>
              <a href={exportQuery("pdf")} className={buttonClass("secondary")}>
                Export PDF
              </a>
            </>
          ) : null
        }
      />
      <FinanceSubnav actor={actor} current="reports" />
      {tab === "project-finance" ? <p className="m-0 text-xs text-muted">Projects are shown cash-based across their whole life (confirmed receipts less confirmed expense payments); the period above does not apply to this tab.</p> : null}
      <RangeFilter preset={range.preset} from={range.from} to={range.to} error={rangeError} />

      {summary ? (
        <section aria-label="Summary" className="rounded-md border border-border bg-surface p-4">
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Stat label="Invoiced" basis="Period total, by issue date" rows={summary.period.invoiceTotalsByCurrency} />
            <Stat label="Received" basis="Period total, by payment date" rows={summary.period.confirmedReceiptsByCurrency} />
            <Stat label="Expenses" basis="Period total, by expense date" rows={summary.period.expenseTotalsByCurrency} />
            <Stat label="Outstanding receivables" basis="As of now, all issued invoices" rows={summary.pointInTime.outstandingReceivablesByCurrency} />
          </dl>
        </section>
      ) : null}

      <nav aria-label="Report tabs" className="flex flex-wrap gap-1 border-b border-border">
        {Object.entries(TAB_LABEL).map(([k, label]) => (
          <Link
            key={k}
            href={`?${q({ tab: k })}`}
            aria-current={tab === k ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex min-h-10 items-center border-b-2 px-3 text-sm",
              tab === k ? "border-primary font-semibold text-foreground" : "border-transparent text-muted hover:text-foreground",
            )}
          >
            {label}
          </Link>
        ))}
      </nav>

      {failure ? (
        <ErrorState title="This report could not be loaded" message={failure} />
      ) : !table || table.rows.length === 0 ? (
        <EmptyState title="No rows in this period" description="Choose a wider period." />
      ) : (
        <TableShell caption={`${TAB_LABEL[tab]} report, ${table.total} rows`} minWidth="44rem">
          <thead className="text-muted">
            <tr>
              {table.head.map((h) => (
                <th key={h} scope="col" className={NUMERIC_HEADS.has(h) ? thNumClass : thClass}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((r, i) => (
              <tr key={i} className="border-t border-border hover:bg-background">
                {r.map((cell, j) => (
                  <td key={j} className={NUMERIC_HEADS.has(table.head[j] ?? "") ? tdNumClass : tdClass}>
                    {cell ?? "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </TableShell>
      )}
      {table && table.total > 0 ? (
        <p className="text-xs text-muted">
          Showing {(page - 1) * PAGE_SIZE + 1}–{(page - 1) * PAGE_SIZE + table.rows.length} of {table.total}.{canExport ? " Export to get every row (PDF is limited to the first 2,000 rows)." : ""}
        </p>
      ) : null}
      <Pager page={page} pages={pages} prevHref={page > 1 ? pageHref(page - 1) : undefined} nextHref={page < pages ? pageHref(page + 1) : undefined} />
    </div>
  );
}
