import { ControlPanel } from "@/components/ui/odoo";
import Link from "next/link";
import { AutoForm } from "@/components/ui/auto-form";
import { FilterPills } from "@/components/ui/filter-pills";
import { Pager } from "@/components/ui/pager";
import { parsePage } from "@/lib/pagination";
import { Icon } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { buttonClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import {
  getFinanceCommandCentreSummary,
  getFinanceSnapshot,
  listExpenses,
  listInvoiceClients,
  listInvoices,
  listReceipts,
  type FinanceSnapshot,
} from "@/modules/finance";
import { projectsOverview } from "@/modules/projects";
import { availableReports } from "@/modules/reports";
import { FinanceSubnav } from "./_components/finance-subnav";
import { ReportsPanel } from "./reports-panel";
import { money } from "../invoices/_components/finance-ui";

export const metadata = { title: "Finance and reports" };

const TABS = ["invoices", "payments", "expenses"] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { invoices: "Invoices", payments: "Payments", expenses: "Expenses" };
const PAGE_SIZE = 25;
const STATUS_OPTIONS: Record<Tab, readonly string[]> = {
  invoices: ["draft", "issued", "partially_paid", "paid", "overdue", "cancelled"],
  payments: ["pending", "confirmed", "reversed"],
  expenses: ["unpaid", "partially_paid", "paid"],
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nice = (v: string) => v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const METHOD: Record<string, string> = { bank_transfer: "Bank transfer", upi: "UPI", cash: "Cash", card: "Card", other: "Other" };

/** "INR 1,200.00" per currency; several currencies are listed, never added together. */
function amounts(list: { currency: string; amount: string }[]): string {
  const nonZero = list.filter((a) => Number(a.amount) !== 0);
  if (nonZero.length === 0) return list[0] ? money(list[0].currency, "0.00") : "0.00";
  return nonZero.map((a) => money(a.currency, a.amount)).join(" · ");
}

function monthRange(today: string) {
  const [y, m] = today.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { fromDate: `${y}-${mm}-01`, toDate: `${y}-${mm}-${String(last).padStart(2, "0")}`, name: new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" }) };
}

function Th({ children, right }: { children: React.ReactNode; right?: boolean }) {
  return <th scope="col" className={cn("p-4 font-medium", right ? "text-right" : "text-left")}>{children}</th>;
}
const Td = ({ children, right, strong }: { children: React.ReactNode; right?: boolean; strong?: boolean }) => (
  <td className={cn("p-4", right && "text-right tabular-nums", strong ? "font-semibold text-foreground" : "text-body")}>{children}</td>
);

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ tab?: string; status?: string; clientId?: string; page?: string; report?: string; period?: string; from?: string; to?: string; priority?: string; projectId?: string; assigneeId?: string }> }) {
  const actor = await requireActor();
  const sp = await searchParams;
  const allowed: Record<Tab, boolean> = {
    invoices: can(actor, "finance.invoices.read"),
    payments: can(actor, "finance.payments.read"),
    expenses: can(actor, "finance.expenses.read"),
  };
  const tabs = TABS.filter((t) => allowed[t]);
  const tab: Tab = tabs.find((t) => t === sp.tab) ?? tabs[0] ?? "invoices";
  const reportsOn = availableReports(actor).length > 0;

  // One tab for money and reports. People without finance access (an employee) see only Reports here.
  if (reportsOn && (sp.tab === "reports" || tabs.length === 0)) {
    return (
      <div className="flex flex-col gap-5">
        <ControlPanel crumbs={[{ label: tabs.length > 0 ? "Finance" : "Reports", href: tabs.length > 0 ? "/finance" : undefined }, ...(tabs.length > 0 ? [{ label: "Reports" }] : [])]} description="Pick a report, choose a period, then export it." />
        {tabs.length > 0 ? (
          <FilterPills
            label="Finance sections"
            pills={[...tabs.map((t) => ({ label: TAB_LABEL[t], href: `/finance?tab=${t}`, active: false })), { label: "Reports", href: "/finance?tab=reports", active: true }]}
          />
        ) : null}
        <ReportsPanel actor={actor} sp={{ report: sp.report, period: sp.period, from: sp.from, to: sp.to, status: sp.status, priority: sp.priority, clientId: sp.clientId, projectId: sp.projectId, assigneeId: sp.assigneeId, page: sp.page }} />
      </div>
    );
  }

  const today = todayInTz(actor.timezone);
  const month = monthRange(today);
  const projectName = new Map((await projectsOverview(actor).catch(() => [])).map((p) => [p.id, p.name]));

  let snapshot: FinanceSnapshot | null = null;
  if (can(actor, "finance.reports.read")) {
    snapshot = await getFinanceSnapshot(actor, { fromDate: month.fromDate, toDate: month.toDate }).catch(() => null);
  }
  const commandCentre = await getFinanceCommandCentreSummary(actor).catch(() => null);
  // Sum EVERY overdue invoice (not just the first page), one currency at a time.
  const overdue = allowed.invoices ? await listInvoices(actor, { status: "overdue", pageSize: 100 }) : null;
  const overdueByCurrency = new Map<string, number>();
  const addOverdue = (rows: { currency: string; outstanding: string }[]) => {
    for (const r of rows) overdueByCurrency.set(r.currency, (overdueByCurrency.get(r.currency) ?? 0) + Math.round(Number(r.outstanding) * 100));
  };
  addOverdue(overdue?.rows ?? []);
  if (overdue) {
    const lastPage = Math.min(Math.ceil(overdue.total / 100), 50);
    for (let p = 2; p <= lastPage; p += 1) addOverdue((await listInvoices(actor, { status: "overdue", page: p, pageSize: 100 })).rows);
  }
  const overdueAmounts = [...overdueByCurrency].map(([currency, n]) => ({ currency, amount: (n / 100).toFixed(2) }));

  // Filters and paging apply to the open tab only; the other tabs just need their total for the pill.
  const status = STATUS_OPTIONS[tab].find((x) => x === sp.status);
  const clientId = tab === "invoices" && sp.clientId && UUID.test(sp.clientId) ? sp.clientId : undefined;
  const page = parsePage(sp.page);
  const filtered = Boolean(status || clientId);
  const [invoices, receipts, expenses] = await Promise.all([
    allowed.invoices ? listInvoices(actor, tab === "invoices" ? { page, pageSize: PAGE_SIZE, status: status as never, clientId } : { pageSize: 1 }) : null,
    allowed.payments ? listReceipts(actor, tab === "payments" ? { page, pageSize: PAGE_SIZE, status: status as never } : { pageSize: 1 }) : null,
    allowed.expenses ? listExpenses(actor, tab === "expenses" ? { page, pageSize: PAGE_SIZE, status: status as never } : { pageSize: 1 }) : null,
  ]);
  const totalOf = async (t: Tab, current: number | undefined) => {
    if (t !== tab || !filtered) return current ?? 0;
    if (t === "invoices") return (await listInvoices(actor, { pageSize: 1 })).total;
    if (t === "payments") return (await listReceipts(actor, { pageSize: 1 })).total;
    return (await listExpenses(actor, { pageSize: 1 })).total;
  };
  const clientsForFilter = tab === "invoices" && allowed.invoices ? await listInvoiceClients(actor).catch(() => []) : [];
  const q = (patch: Record<string, string | undefined>) => {
    const qs = new URLSearchParams({ tab });
    for (const [k, v] of Object.entries({ status, clientId, ...patch })) if (v) qs.set(k, v);
    return `/finance?${qs.toString()}`;
  };

  const stats = [
    { label: "Outstanding", value: snapshot ? amounts(snapshot.pointInTime.outstandingReceivables) : "—", hint: "Issued and overdue invoices", tone: "" },
    {
      label: "Overdue",
      value: overdue ? amounts(overdueAmounts) : "—",
      hint: overdue ? `${overdue.total} ${overdue.total === 1 ? "invoice" : "invoices"} past ${overdue.total === 1 ? "its" : "their"} due date` : "",
      tone: overdue && overdue.total > 0 ? "text-danger" : "",
    },
    {
      label: `Received in ${month.name}`,
      value: snapshot ? amounts(snapshot.periodTotals.confirmedReceiptsByPaymentDate) : "—",
      hint: "Confirmed payments",
      tone: "text-primary-ink",
    },
    { label: `Expenses in ${month.name}`, value: snapshot ? amounts(snapshot.periodTotals.expensesByExpenseDate) : "—", hint: "By expense date", tone: "" },
  ];

  const primary =
    tab === "invoices" && can(actor, "finance.invoices.create")
      ? { href: "/invoices/new", label: "Create invoice" }
      : tab === "payments" && can(actor, "finance.payments.record")
        ? { href: "/finance?tab=invoices", label: "Record payment" }
        : tab === "expenses" && can(actor, "finance.expenses.create")
          ? { href: "/expenses/new", label: "Add expense" }
          : null;
  const counts: Record<Tab, number> = {
    invoices: await totalOf("invoices", invoices?.total),
    payments: await totalOf("payments", receipts?.total),
    expenses: await totalOf("expenses", expenses?.total),
  };
  const activeTotal = tab === "invoices" ? (invoices?.total ?? 0) : tab === "payments" ? (receipts?.total ?? 0) : (expenses?.total ?? 0);
  const pages = Math.max(1, Math.ceil(activeTotal / PAGE_SIZE));

  if (tabs.length === 0) {
    if (commandCentre) {
      return (
        <div className="flex flex-col gap-5 min-w-0">
          <ControlPanel crumbs={[{ label: "Finance" }]} description="Finance workspace modules." />
          <FinanceSubnav actor={actor} current="overview" />
        </div>
      );
    }
    return <p className="rounded-lg border border-border bg-surface p-5 text-muted">You do not have access to finance.</p>;
  }

  const attentionLinks: Array<{ label: string; count: number; href: string }> = [];
  if (commandCentre) {
    if (commandCentre.attention.pendingReceiptsCount > 0) {
      attentionLinks.push({ label: `${commandCentre.attention.pendingReceiptsCount} pending receipts`, count: commandCentre.attention.pendingReceiptsCount, href: "/finance?tab=payments&status=pending" });
    }
    if (commandCentre.attention.pendingExpensePaymentsCount > 0) {
      attentionLinks.push({ label: `${commandCentre.attention.pendingExpensePaymentsCount} pending expense payouts`, count: commandCentre.attention.pendingExpensePaymentsCount, href: "/finance?tab=expenses" });
    }
    if (commandCentre.attention.pendingExpenseApprovalsCount > 0) {
      attentionLinks.push({ label: `${commandCentre.attention.pendingExpenseApprovalsCount} expense approvals`, count: commandCentre.attention.pendingExpenseApprovalsCount, href: "/finance/outgoing" });
    }
    if (commandCentre.attention.pendingPartnerClaimsCount > 0) {
      attentionLinks.push({ label: `${commandCentre.attention.pendingPartnerClaimsCount} partner claims to review`, count: commandCentre.attention.pendingPartnerClaimsCount, href: "/finance/partner-claims" });
    }
    if ((commandCentre.attention.pendingEmployeeApprovalsCount ?? 0) > 0) {
      attentionLinks.push({ label: `${commandCentre.attention.pendingEmployeeApprovalsCount} employee payouts pending`, count: commandCentre.attention.pendingEmployeeApprovalsCount!, href: "/finance/employee-payments" });
    }
    if (commandCentre.attention.unreconciledTransactionsCount > 0) {
      attentionLinks.push({ label: `${commandCentre.attention.unreconciledTransactionsCount} unreconciled bank entries`, count: commandCentre.attention.unreconciledTransactionsCount, href: "/finance/accounts" });
    }
  }

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance" }, { label: TAB_LABEL[tab] }]}
        description="Cash accounts, transactions, invoices, expenses, claims, payroll and reports."
        actions={
        <div className="flex flex-wrap gap-2">
          {primary ? (
            <Link href={primary.href} className={buttonClass("primary", "gap-2")}>
              <Icon name="plus" size={18} strokeWidth={2.2} />
              {primary.label}
            </Link>
          ) : null}
          {can(actor, "finance.reports.read") ? (
            <Link href="/finance-reports" className={buttonClass("secondary")}>Finance reports</Link>
          ) : null}
          {can(actor, "finance.categories.manage") ? (
            <Link href="/expenses/categories" className={buttonClass("secondary")}>Expense categories</Link>
          ) : null}
        </div>
        }
      />

      <FinanceSubnav actor={actor} current="overview" />

      {commandCentre ? (
        <section aria-label="Cash and payables overview" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-border bg-surface px-4 py-3">
            <div className="text-xs text-muted">Total cash across accounts</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
              {money(commandCentre.currency, commandCentre.totalCashBalance)}
            </div>
            <div className="mt-0.5 text-xs text-muted">
              {commandCentre.accounts.length} active {commandCentre.accounts.length === 1 ? "account" : "accounts"}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-surface px-4 py-3">
            <div className="text-xs text-muted">{month.name} cash net</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
              {money(commandCentre.currency, commandCentre.cashFlow.netMonth)}
            </div>
            <div className="mt-0.5 text-xs text-muted">
              In {money(commandCentre.currency, commandCentre.cashFlow.inflowMonth)} · Out {money(commandCentre.currency, commandCentre.cashFlow.outflowMonth)}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-surface px-4 py-3">
            <div className="text-xs text-muted">Client advances & payables</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
              {money(commandCentre.currency, commandCentre.payables.unpaidVendorTotal)}
            </div>
            <div className="mt-0.5 text-xs text-muted">
              Unpaid bills · Advances held: {money(commandCentre.currency, commandCentre.receivables.unallocatedAdvances)}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-surface px-4 py-3">
            <div className="text-xs text-muted">Claims & attention</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-foreground">
              {money(commandCentre.currency, commandCentre.payables.approvedClaimsUnpaid)}
            </div>
            <div className="mt-0.5 text-xs text-muted">Approved partner claims unpaid</div>
          </div>
        </section>
      ) : null}

      {attentionLinks.length > 0 ? (
        <section aria-label="Items needing attention" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-xs">
          <span className="font-semibold text-foreground">Attention needed:</span>
          {attentionLinks.map((a) => (
            <Link key={a.label} href={a.href} className="rounded-md bg-background px-2.5 py-1 font-medium text-primary-ink hover:underline">
              {a.label}
            </Link>
          ))}
        </section>
      ) : null}

      <section aria-label="Finance summary" className="grid grid-cols-2 rounded-lg border border-border bg-surface lg:grid-cols-4">
        {stats.map((k, i) => (
          <div key={k.label} className={cn("px-5 py-4", i > 0 && "lg:border-l lg:border-border", i % 2 === 1 && "border-l border-border")}>
            <div className="text-xs text-muted">{k.label}</div>
            <div className={cn("mt-1 text-[22px] font-semibold tracking-tight text-foreground", k.tone)}>{k.value}</div>
            <div className="mt-0.5 text-xs text-muted">{k.hint}</div>
          </div>
        ))}
      </section>

      <FilterPills
        label="Finance sections"
        pills={[...tabs.map((t) => ({ label: TAB_LABEL[t], href: `/finance?tab=${t}`, count: counts[t], active: t === tab })), ...(reportsOn ? [{ label: "Reports", href: "/finance?tab=reports", active: false }] : [])]}
      />

      <AutoForm className="flex flex-wrap items-center gap-2" label={`Filter ${TAB_LABEL[tab].toLowerCase()}`}>
        <input type="hidden" name="tab" value={tab} />
        <label htmlFor="fin-status" className="sr-only">Status</label>
        <select id="fin-status" name="status" defaultValue={status ?? ""} className="h-10 rounded-lg border border-field bg-surface px-2.5 text-foreground">
          <option value="">All statuses</option>
          {STATUS_OPTIONS[tab].map((x) => (
            <option key={x} value={x}>{nice(x)}</option>
          ))}
        </select>
        {clientsForFilter.length > 0 ? (
          <>
            <label htmlFor="fin-client" className="sr-only">Client</label>
            <select id="fin-client" name="clientId" defaultValue={clientId ?? ""} className="h-10 rounded-lg border border-field bg-surface px-2.5 text-foreground">
              <option value="">All clients</option>
              {clientsForFilter.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </>
        ) : null}
        {filtered ? <Link href={`/finance?tab=${tab}`} className="text-[13px] font-medium text-primary-ink hover:text-primary-hover">Clear</Link> : null}
      </AutoForm>

      <section aria-label={TAB_LABEL[tab]} tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        {tab === "invoices" && invoices ? (
          invoices.rows.length === 0 ? (
            <p className="px-5 py-10 text-center text-muted">{filtered ? "No invoices match these filters." : "No invoices yet."}</p>
          ) : (
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  <Th>Invoice</Th><Th>Client</Th><Th>Project</Th><Th>Due</Th><Th right>Amount</Th><Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {invoices.rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <Td strong>
                      <Link href={`/invoices/${r.id}`} className="hover:text-primary-ink">{r.invoiceNumber ?? "Draft"}</Link>
                    </Td>
                    <Td>{r.clientName}</Td>
                    <Td>{r.projectId ? (projectName.get(r.projectId) ?? "—") : "—"}</Td>
                    <Td>{r.dueDate ?? "—"}</Td>
                    <Td right>{money(r.currency, r.total)}</Td>
                    <Td><StatusBadge status={r.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : null}

        {tab === "payments" && receipts ? (
          receipts.rows.length === 0 ? (
            <p className="px-5 py-10 text-center text-muted">{filtered ? "No payments match this filter." : "No payments recorded yet. Open an issued invoice to record one."}</p>
          ) : (
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  <Th>Payment</Th><Th>Client</Th><Th>Applied to</Th><Th>Account</Th><Th>Received</Th><Th>Method</Th><Th right>Amount</Th><Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {receipts.rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <Td strong>
                      <Link href={`/payments/${r.id}`} className="hover:text-primary-ink">{r.reference ?? "Receipt"}</Link>
                    </Td>
                    <Td>{r.clientName}</Td>
                    <Td>{r.invoiceNumber ?? (r.isAdvance ? "Client advance" : "Multi-invoice")}</Td>
                    <Td>{r.accountName ?? "—"}</Td>
                    <Td>{r.paymentDate}</Td>
                    <Td>{METHOD[r.method] ?? r.method}</Td>
                    <Td right>{money(r.currency, r.amount)}</Td>
                    <Td><StatusBadge status={r.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : null}

        {tab === "expenses" && expenses ? (
          expenses.rows.length === 0 ? (
            <p className="px-5 py-10 text-center text-muted">{filtered ? "No expenses match this filter." : "No expenses yet."}</p>
          ) : (
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <thead>
                <tr className="text-xs text-muted">
                  <Th>Expense</Th><Th>Description</Th><Th>Project</Th><Th>Date</Th><Th right>Amount</Th><Th>Status</Th>
                </tr>
              </thead>
              <tbody>
                {expenses.rows.map((r) => (
                  <tr key={r.id} className="border-t border-border">
                    <Td strong>
                      <Link href={`/expenses/${r.id}`} className="hover:text-primary-ink">{r.expenseCode}</Link>
                    </Td>
                    <Td>{r.description}</Td>
                    <Td>{r.projectId ? (projectName.get(r.projectId) ?? "—") : "Internal"}</Td>
                    <Td>{r.expenseDate}</Td>
                    <Td right>{money(r.currency, r.total)}</Td>
                    <Td><StatusBadge status={r.status} /></Td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : null}
      </section>
      <Pager page={page} pages={pages} prevHref={page > 1 ? q({ page: String(page - 1) }) : undefined} nextHref={page < pages ? q({ page: String(page + 1) }) : undefined} />
    </div>
  );
}
