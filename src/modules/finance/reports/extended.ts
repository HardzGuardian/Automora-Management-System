import "server-only";
import { and, asc, desc, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  accountTransactions,
  clients,
  companies,
  employeePaymentRecords,
  employees,
  expensePayments,
  expenses,
  financeRefunds,
  financialAccounts,
  invoiceItems,
  invoices,
  partnerExpenseClaims,
  payees,
  paymentAllocations,
  payments,
  services,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { addMoneyStr, formatSignedMoney, requireAnyPermission, subMoneyStr } from "../validation";
import { listFinancialAccounts } from "../accounts/service";
import { getReceivablesAging } from "../invoices/receivables";
import { financeReportRangeSchema, type FinanceReportRange } from "./schemas";

function parseRange(range: FinanceReportRange): FinanceReportRange {
  const parsed = financeReportRangeSchema.safeParse(range);
  if (!parsed.success) throw new DomainError("VALIDATION", "Report date range is invalid.", parsed.error.flatten());
  return parsed.data;
}

export async function getFinanceCommandCentreSummary(actor: Actor) {
  requireAnyPermission(actor, [
    "finance.reports.read",
    "finance.invoices.read",
    "finance.payments.read",
    "finance.expenses.read",
    "finance.accounts.read",
    "finance.transactions.read",
  ]);
  const today = todayInTz(actor.timezone);
  const monthStart = `${today.slice(0, 7)}-01`;
  const [yr, mo] = today.split("-").map(Number);
  const fyStartYear = mo >= 4 ? yr : yr - 1;
  const fyStart = `${fyStartYear}-04-01`;

  const canEmployee = actor.permissions.has("finance.employee_payments.read");
  const canClaims = actor.permissions.has("finance.partner_claims.read") || actor.permissions.has("finance.partner_claims.submit");

  const [company] = await db.select({ currency: companies.currency }).from(companies).where(eq(companies.id, actor.companyId));
  const accounts = await listFinancialAccounts(actor);

  const [monthCash] = await db
    .select({
      inflowToday: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.transactionDate} = ${today} AND ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflowToday: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.transactionDate} = ${today} AND ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      inflowMonth: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.transactionDate} >= ${monthStart} AND ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflowMonth: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.transactionDate} >= ${monthStart} AND ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      inflowFy: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.transactionDate} >= ${fyStart} AND ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflowFy: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.transactionDate} >= ${fyStart} AND ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      unreconciledTxns: sql<number>`COUNT(*) FILTER (WHERE ${accountTransactions.isReconciled} = false AND ${accountTransactions.status} = 'posted' AND ${accountTransactions.reversalOfId} IS NULL)::int`,
    })
    .from(accountTransactions)
    .where(
      and(
        eq(accountTransactions.companyId, actor.companyId),
        sql`${accountTransactions.category} NOT IN ('transfer_in', 'transfer_out')`,
      ),
    );

  const aging = actor.permissions.has("finance.invoices.read") || actor.permissions.has("finance.reports.read")
    ? await getReceivablesAging(actor, today)
    : null;

  const [pendingReceiptsRow] = await db
    .select({ count: sql<number>`COUNT(*)::int`, total: sql<string>`COALESCE(SUM(${payments.amount}::numeric), 0)::numeric` })
    .from(payments)
    .where(and(eq(payments.companyId, actor.companyId), eq(payments.status, "pending")));

  const [pendingExpPayRow] = await db
    .select({ count: sql<number>`COUNT(*)::int`, total: sql<string>`COALESCE(SUM(${expensePayments.amount}::numeric), 0)::numeric` })
    .from(expensePayments)
    .where(and(eq(expensePayments.companyId, actor.companyId), eq(expensePayments.status, "pending")));

  const [pendingExpApprovalRow] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(expenses)
    .where(and(eq(expenses.companyId, actor.companyId), eq(expenses.approvalStatus, "pending"), isNull(expenses.archivedAt)));

  const vendorPayables = await db
    .select({
      id: expenses.id,
      total: expenses.total,
      dueDate: expenses.dueDate,
      paid: sql<string>`COALESCE(SUM(CASE WHEN ${expensePayments.status} = 'confirmed' AND ${expensePayments.reversedAt} IS NULL THEN ${expensePayments.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(expenses)
    .leftJoin(expensePayments, eq(expensePayments.expenseId, expenses.id))
    .where(and(eq(expenses.companyId, actor.companyId), eq(expenses.fundingSource, "company_account"), isNull(expenses.archivedAt)))
    .groupBy(expenses.id, expenses.total, expenses.dueDate);

  let unpaidVendorTotal = "0.00";
  let overduePayablesCount = 0;
  for (const vp of vendorPayables) {
    const out = subMoneyStr(fromMinor(toMinor(vp.total)), fromMinor(toMinor(vp.paid)));
    if (toMinor(out) > 0) {
      unpaidVendorTotal = addMoneyStr(unpaidVendorTotal, out);
      if (vp.dueDate && vp.dueDate < today) overduePayablesCount += 1;
    }
  }

  let pendingClaimsCount = 0;
  let approvedClaimsUnpaid = "0.00";
  if (canClaims) {
    const claimRows = await db
      .select({
        status: partnerExpenseClaims.status,
        amount: partnerExpenseClaims.amount,
        reimbursedAmount: partnerExpenseClaims.reimbursedAmount,
      })
      .from(partnerExpenseClaims)
      .where(eq(partnerExpenseClaims.companyId, actor.companyId));
    for (const c of claimRows) {
      if (c.status === "submitted" || c.status === "queried") pendingClaimsCount += 1;
      if (c.status === "approved" || c.status === "partially_reimbursed") {
        approvedClaimsUnpaid = addMoneyStr(approvedClaimsUnpaid, subMoneyStr(c.amount, c.reimbursedAmount));
      }
    }
  }

  let pendingEmployeePay = "0.00";
  let pendingEmployeeApprovalCount = 0;
  if (canEmployee) {
    const empRows = await db
      .select({
        status: employeePaymentRecords.status,
        approvalStatus: employeePaymentRecords.approvalStatus,
        netAmount: employeePaymentRecords.netAmount,
        paidAmount: employeePaymentRecords.paidAmount,
      })
      .from(employeePaymentRecords)
      .where(eq(employeePaymentRecords.companyId, actor.companyId));
    for (const e of empRows) {
      if (e.approvalStatus === "pending") pendingEmployeeApprovalCount += 1;
      if (e.status === "approved" || e.status === "partially_paid") {
        pendingEmployeePay = addMoneyStr(pendingEmployeePay, subMoneyStr(e.netAmount, e.paidAmount));
      }
    }
  }

  const totalCashBalance = accounts.reduce((sum, a) => addMoneyStr(sum, a.currentBalance), "0.00");
  const inflowMonth = fromMinor(toMinor(monthCash?.inflowMonth ?? "0"));
  const outflowMonth = fromMinor(toMinor(monthCash?.outflowMonth ?? "0"));
  const inflowFy = fromMinor(toMinor(monthCash?.inflowFy ?? "0"));
  const outflowFy = fromMinor(toMinor(monthCash?.outflowFy ?? "0"));

  return {
    currency: company?.currency ?? "INR",
    today,
    fyStart,
    monthStart,
    totalCashBalance,
    accounts,
    cashFlow: {
      inflowToday: fromMinor(toMinor(monthCash?.inflowToday ?? "0")),
      outflowToday: fromMinor(toMinor(monthCash?.outflowToday ?? "0")),
      inflowMonth,
      outflowMonth,
      netMonth: subMoneyStr(inflowMonth, outflowMonth),
      inflowFy,
      outflowFy,
      netFy: subMoneyStr(inflowFy, outflowFy),
    },
    receivables: {
      totalOutstanding: aging?.totals.totalOutstanding ?? "0.00",
      overdueTotal: aging
        ? addMoneyStr(addMoneyStr(aging.totals.days1To30, aging.totals.days31To60), addMoneyStr(aging.totals.days61To90, aging.totals.days90Plus))
        : "0.00",
      overdueInvoiceCount: aging?.invoices.filter((i) => i.daysOverdue > 0).length ?? 0,
      unallocatedAdvances: aging?.totals.totalUnallocatedAdvances ?? "0.00",
    },
    payables: {
      unpaidVendorTotal,
      overduePayablesCount,
      approvedClaimsUnpaid,
      pendingEmployeePay: canEmployee ? pendingEmployeePay : null,
    },
    attention: {
      pendingReceiptsCount: pendingReceiptsRow?.count ?? 0,
      pendingReceiptsAmount: fromMinor(toMinor(pendingReceiptsRow?.total ?? "0")),
      pendingExpensePaymentsCount: pendingExpPayRow?.count ?? 0,
      pendingExpenseApprovalsCount: pendingExpApprovalRow?.count ?? 0,
      pendingPartnerClaimsCount: pendingClaimsCount,
      pendingEmployeeApprovalsCount: canEmployee ? pendingEmployeeApprovalCount : null,
      unreconciledTransactionsCount: monthCash?.unreconciledTxns ?? 0,
    },
  };
}

export async function getClientFinanceSummaryReport(actor: Actor, rawRange: FinanceReportRange) {
  requirePermission(actor, "finance.reports.read");
  const range = parseRange(rawRange);

  const clientList = await db
    .select({ id: clients.id, name: clients.name })
    .from(clients)
    .where(eq(clients.companyId, actor.companyId))
    .orderBy(asc(clients.name));

  const invoicedRows = await db
    .select({
      clientId: invoices.clientId,
      totalInvoiced: sql<string>`COALESCE(SUM(${invoices.total}::numeric), 0)::numeric`,
      invoiceCount: sql<number>`COUNT(*)::int`,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, actor.companyId),
        eq(invoices.status, "issued"),
        gte(invoices.issueDate, range.fromDate),
        lte(invoices.issueDate, range.toDate),
      ),
    )
    .groupBy(invoices.clientId);

  const receivedRows = await db
    .select({
      clientId: payments.clientId,
      totalReceived: sql<string>`COALESCE(SUM(${payments.amount}::numeric), 0)::numeric`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.companyId, actor.companyId),
        eq(payments.status, "confirmed"),
        isNull(payments.reversedAt),
        gte(payments.paymentDate, range.fromDate),
        lte(payments.paymentDate, range.toDate),
      ),
    )
    .groupBy(payments.clientId);

  const refundedRows = await db
    .select({
      clientId: financeRefunds.clientId,
      totalRefunded: sql<string>`COALESCE(SUM(${financeRefunds.amount}::numeric), 0)::numeric`,
    })
    .from(financeRefunds)
    .where(
      and(
        eq(financeRefunds.companyId, actor.companyId),
        eq(financeRefunds.direction, "client_refund"),
        eq(financeRefunds.status, "confirmed"),
        gte(financeRefunds.refundDate, range.fromDate),
        lte(financeRefunds.refundDate, range.toDate),
      ),
    )
    .groupBy(financeRefunds.clientId);

  const aging = await getReceivablesAging(actor);
  const agingMap = new Map(aging.clients.map((c) => [c.clientId, c]));
  const invMap = new Map(invoicedRows.map((r) => [r.clientId, r]));
  const recMap = new Map(receivedRows.map((r) => [r.clientId, r.totalReceived]));
  const refMap = new Map(refundedRows.filter((r) => r.clientId).map((r) => [r.clientId!, r.totalRefunded]));

  return clientList
    .map((c) => {
      const inv = invMap.get(c.id);
      const ag = agingMap.get(c.id);
      const totalInvoiced = fromMinor(toMinor(inv?.totalInvoiced ?? "0"));
      const totalReceived = fromMinor(toMinor(recMap.get(c.id) ?? "0"));
      const totalRefunded = fromMinor(toMinor(refMap.get(c.id) ?? "0"));
      return {
        clientId: c.id,
        clientName: c.name,
        invoiceCount: inv?.invoiceCount ?? 0,
        totalInvoiced,
        totalReceived,
        totalRefunded,
        unallocatedAdvances: ag?.unallocatedAdvances ?? "0.00",
        outstandingReceivables: ag?.totalOutstanding ?? "0.00",
      };
    })
    .filter(
      (r) =>
        r.invoiceCount > 0 ||
        toMinor(r.totalReceived) > 0 ||
        toMinor(r.unallocatedAdvances) > 0 ||
        toMinor(r.outstandingReceivables) > 0,
    );
}

export async function getServiceRevenueReport(actor: Actor, rawRange: FinanceReportRange) {
  requirePermission(actor, "finance.reports.read");
  const range = parseRange(rawRange);

  const items = await db
    .select({
      invoiceId: invoices.id,
      invoiceTotal: invoices.total,
      serviceId: invoiceItems.serviceId,
      serviceName: sql<string>`COALESCE(${services.name}, ${invoiceItems.serviceNameSnapshot}, 'Unlinked / Custom Line')`,
      lineSubtotal: invoiceItems.subtotal,
      lineDiscount: invoiceItems.discount,
      lineTax: invoiceItems.taxAmount,
      lineTotal: invoiceItems.lineTotal,
    })
    .from(invoiceItems)
    .innerJoin(invoices, eq(invoices.id, invoiceItems.invoiceId))
    .leftJoin(services, eq(services.id, invoiceItems.serviceId))
    .where(
      and(
        eq(invoiceItems.companyId, actor.companyId),
        eq(invoices.status, "issued"),
        gte(invoices.issueDate, range.fromDate),
        lte(invoices.issueDate, range.toDate),
      ),
    );

  const paidRows = await db
    .select({
      invoiceId: paymentAllocations.invoiceId,
      paid: sql<string>`COALESCE(SUM(${paymentAllocations.amount}::numeric), 0)::numeric`,
    })
    .from(paymentAllocations)
    .innerJoin(
      payments,
      and(
        eq(payments.id, paymentAllocations.paymentId),
        eq(payments.status, "confirmed"),
        isNull(payments.reversedAt),
      ),
    )
    .where(eq(paymentAllocations.companyId, actor.companyId))
    .groupBy(paymentAllocations.invoiceId);

  const paidMap = new Map(paidRows.map((p) => [p.invoiceId, toMinor(p.paid)]));

  const groups = new Map<
    string,
    {
      serviceId: string | null;
      serviceName: string;
      lineCount: number;
      invoicedNet: string;
      invoicedTax: string;
      invoicedGross: string;
      collectedReceipts: string;
    }
  >();

  for (const row of items) {
    const key = row.serviceId ?? `label:${row.serviceName}`;
    const cur = groups.get(key) ?? {
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      lineCount: 0,
      invoicedNet: "0.00",
      invoicedTax: "0.00",
      invoicedGross: "0.00",
      collectedReceipts: "0.00",
    };
    const net = subMoneyStr(fromMinor(toMinor(row.lineSubtotal)), fromMinor(toMinor(row.lineDiscount)));
    const tax = fromMinor(toMinor(row.lineTax));
    const gross = fromMinor(toMinor(row.lineTotal));
    const invTotalMinor = toMinor(row.invoiceTotal);
    const invPaidMinor = paidMap.get(row.invoiceId) ?? 0;
    const linePaidMinor =
      invTotalMinor > 0 ? Math.round((toMinor(gross) * invPaidMinor) / invTotalMinor) : 0;

    cur.lineCount += 1;
    cur.invoicedNet = addMoneyStr(cur.invoicedNet, net);
    cur.invoicedTax = addMoneyStr(cur.invoicedTax, tax);
    cur.invoicedGross = addMoneyStr(cur.invoicedGross, gross);
    cur.collectedReceipts = addMoneyStr(cur.collectedReceipts, fromMinor(linePaidMinor));
    groups.set(key, cur);
  }

  return [...groups.values()].sort((a, b) => toMinor(b.invoicedGross) - toMinor(a.invoicedGross));
}

export async function getPartnerSpendingReport(actor: Actor, rawRange: FinanceReportRange) {
  requireAnyPermission(actor, ["finance.reports.read", "finance.partner_claims.read"]);
  const range = parseRange(rawRange);

  const claims = await db
    .select({
      partnerEmployeeId: partnerExpenseClaims.partnerEmployeeId,
      partnerName: employees.fullName,
      status: partnerExpenseClaims.status,
      amount: partnerExpenseClaims.amount,
      reimbursedAmount: partnerExpenseClaims.reimbursedAmount,
    })
    .from(partnerExpenseClaims)
    .innerJoin(employees, eq(employees.id, partnerExpenseClaims.partnerEmployeeId))
    .where(
      and(
        eq(partnerExpenseClaims.companyId, actor.companyId),
        gte(partnerExpenseClaims.expenseDate, range.fromDate),
        lte(partnerExpenseClaims.expenseDate, range.toDate),
        ne(partnerExpenseClaims.status, "cancelled"),
      ),
    );

  const byPartner = new Map<
    string,
    {
      partnerEmployeeId: string;
      partnerName: string;
      claimCount: number;
      totalSpent: string;
      approvedAmount: string;
      reimbursedAmount: string;
      outstandingReimbursement: string;
    }
  >();

  for (const c of claims) {
    const cur = byPartner.get(c.partnerEmployeeId) ?? {
      partnerEmployeeId: c.partnerEmployeeId,
      partnerName: c.partnerName,
      claimCount: 0,
      totalSpent: "0.00",
      approvedAmount: "0.00",
      reimbursedAmount: "0.00",
      outstandingReimbursement: "0.00",
    };
    const amt = fromMinor(toMinor(c.amount));
    const reimb = fromMinor(toMinor(c.reimbursedAmount));
    cur.claimCount += 1;
    cur.totalSpent = addMoneyStr(cur.totalSpent, amt);
    if (c.status === "approved" || c.status === "partially_reimbursed" || c.status === "reimbursed") {
      cur.approvedAmount = addMoneyStr(cur.approvedAmount, amt);
      cur.reimbursedAmount = addMoneyStr(cur.reimbursedAmount, reimb);
      cur.outstandingReimbursement = addMoneyStr(cur.outstandingReimbursement, subMoneyStr(amt, reimb));
    }
    byPartner.set(c.partnerEmployeeId, cur);
  }
  return [...byPartner.values()].sort((a, b) => toMinor(b.totalSpent) - toMinor(a.totalSpent));
}

export async function getAccountMovementReport(actor: Actor, rawRange: FinanceReportRange) {
  requirePermission(actor, "finance.reports.read");
  const range = parseRange(rawRange);

  const accounts = await db
    .select()
    .from(financialAccounts)
    .where(eq(financialAccounts.companyId, actor.companyId))
    .orderBy(desc(financialAccounts.isDefault), asc(financialAccounts.name));

  const txns = await db
    .select({
      accountId: accountTransactions.accountId,
      transactionDate: accountTransactions.transactionDate,
      direction: accountTransactions.direction,
      amount: accountTransactions.amount,
    })
    .from(accountTransactions)
    .where(and(eq(accountTransactions.companyId, actor.companyId), lte(accountTransactions.transactionDate, range.toDate)));

  return accounts.map((acc) => {
    let openingAsOfFrom = formatSignedMoney(acc.openingBalance);
    let periodInflow = "0.00";
    let periodOutflow = "0.00";

    for (const t of txns) {
      if (t.accountId !== acc.id) continue;
      if (t.transactionDate < range.fromDate) {
        openingAsOfFrom = t.direction === "inflow" ? addMoneyStr(openingAsOfFrom, t.amount) : subMoneyStr(openingAsOfFrom, t.amount);
      } else {
        if (t.direction === "inflow") periodInflow = addMoneyStr(periodInflow, t.amount);
        else periodOutflow = addMoneyStr(periodOutflow, t.amount);
      }
    }
    const netMovement = subMoneyStr(periodInflow, periodOutflow);
    const closingBalance = addMoneyStr(openingAsOfFrom, netMovement);
    return {
      accountId: acc.id,
      accountName: acc.name,
      accountType: acc.type,
      currency: acc.currency,
      openingBalance: openingAsOfFrom,
      inflows: periodInflow,
      outflows: periodOutflow,
      netMovement,
      closingBalance,
    };
  });
}

export async function getMonthlyFinanceSummaryReport(actor: Actor, rawRange: FinanceReportRange) {
  requirePermission(actor, "finance.reports.read");
  const range = parseRange(rawRange);

  const cashRows = await db
    .select({
      month: sql<string>`TO_CHAR(${accountTransactions.transactionDate}::date, 'YYYY-MM')`,
      inflows: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflows: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(accountTransactions)
    .where(
      and(
        eq(accountTransactions.companyId, actor.companyId),
        gte(accountTransactions.transactionDate, range.fromDate),
        lte(accountTransactions.transactionDate, range.toDate),
        sql`${accountTransactions.category} NOT IN ('transfer_in', 'transfer_out')`,
      ),
    )
    .groupBy(sql`TO_CHAR(${accountTransactions.transactionDate}::date, 'YYYY-MM')`);

  const invRows = await db
    .select({
      month: sql<string>`TO_CHAR(${invoices.issueDate}::date, 'YYYY-MM')`,
      invoiced: sql<string>`COALESCE(SUM(${invoices.total}::numeric), 0)::numeric`,
    })
    .from(invoices)
    .where(
      and(
        eq(invoices.companyId, actor.companyId),
        eq(invoices.status, "issued"),
        gte(invoices.issueDate, range.fromDate),
        lte(invoices.issueDate, range.toDate),
      ),
    )
    .groupBy(sql`TO_CHAR(${invoices.issueDate}::date, 'YYYY-MM')`);

  const expRows = await db
    .select({
      month: sql<string>`TO_CHAR(${expenses.expenseDate}::date, 'YYYY-MM')`,
      expensesTotal: sql<string>`COALESCE(SUM(${expenses.total}::numeric), 0)::numeric`,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.companyId, actor.companyId),
        isNull(expenses.archivedAt),
        gte(expenses.expenseDate, range.fromDate),
        lte(expenses.expenseDate, range.toDate),
      ),
    )
    .groupBy(sql`TO_CHAR(${expenses.expenseDate}::date, 'YYYY-MM')`);

  const monthSet = new Set<string>([
    ...cashRows.map((c) => c.month),
    ...invRows.map((i) => i.month),
    ...expRows.map((e) => e.month),
  ]);
  const cashMap = new Map(cashRows.map((c) => [c.month, c]));
  const invMap = new Map(invRows.map((i) => [i.month, i.invoiced]));
  const expMap = new Map(expRows.map((e) => [e.month, e.expensesTotal]));

  return [...monthSet].sort().map((month) => {
    const c = cashMap.get(month);
    const inflows = fromMinor(toMinor(c?.inflows ?? "0"));
    const outflows = fromMinor(toMinor(c?.outflows ?? "0"));
    return {
      month,
      invoiced: fromMinor(toMinor(invMap.get(month) ?? "0")),
      expensesIncurred: fromMinor(toMinor(expMap.get(month) ?? "0")),
      cashInflows: inflows,
      cashOutflows: outflows,
      netCashFlow: subMoneyStr(inflows, outflows),
    };
  });
}

export async function getPayeeHistoryReport(actor: Actor, rawRange: FinanceReportRange) {
  requirePermission(actor, "finance.reports.read");
  const range = parseRange(rawRange);

  const rows = await db
    .select({
      payeeId: expenses.payeeId,
      payeeName: sql<string>`COALESCE(${payees.name}, ${expenses.payee})`,
      totalBilled: sql<string>`COALESCE(SUM(${expenses.total}::numeric), 0)::numeric`,
      expenseCount: sql<number>`COUNT(DISTINCT ${expenses.id})::int`,
      totalPaid: sql<string>`COALESCE(SUM(CASE WHEN ${expensePayments.status} = 'confirmed' AND ${expensePayments.reversedAt} IS NULL THEN ${expensePayments.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(expenses)
    .leftJoin(payees, eq(payees.id, expenses.payeeId))
    .leftJoin(expensePayments, eq(expensePayments.expenseId, expenses.id))
    .where(
      and(
        eq(expenses.companyId, actor.companyId),
        isNull(expenses.archivedAt),
        gte(expenses.expenseDate, range.fromDate),
        lte(expenses.expenseDate, range.toDate),
      ),
    )
    .groupBy(expenses.payeeId, sql`COALESCE(${payees.name}, ${expenses.payee})`)
    .orderBy(asc(sql`COALESCE(${payees.name}, ${expenses.payee})`));

  return rows.map((r) => {
    const totalBilled = fromMinor(toMinor(r.totalBilled));
    const totalPaid = fromMinor(toMinor(r.totalPaid));
    return {
      payeeId: r.payeeId,
      payeeName: r.payeeName,
      expenseCount: r.expenseCount,
      totalBilled,
      totalPaid,
      outstanding: subMoneyStr(totalBilled, totalPaid),
    };
  });
}

export async function getEmployeePaymentRegisterReport(actor: Actor, rawRange: FinanceReportRange) {
  requirePermission(actor, "finance.reports.read");
  requirePermission(actor, "finance.employee_payments.read");
  const range = parseRange(rawRange);

  const rows = await db
    .select({
      paymentCode: employeePaymentRecords.paymentCode,
      employeeId: employeePaymentRecords.employeeId,
      employeeName: employees.fullName,
      employeeCode: employees.employeeCode,
      paymentType: employeePaymentRecords.paymentType,
      payPeriodStart: employeePaymentRecords.payPeriodStart,
      payPeriodEnd: employeePaymentRecords.payPeriodEnd,
      grossAmount: employeePaymentRecords.grossAmount,
      deductionAmount: employeePaymentRecords.deductionAmount,
      advanceRecoveryAmount: employeePaymentRecords.advanceRecoveryAmount,
      netAmount: employeePaymentRecords.netAmount,
      paidAmount: employeePaymentRecords.paidAmount,
      status: employeePaymentRecords.status,
      createdAt: employeePaymentRecords.createdAt,
    })
    .from(employeePaymentRecords)
    .innerJoin(employees, eq(employees.id, employeePaymentRecords.employeeId))
    .where(
      and(
        eq(employeePaymentRecords.companyId, actor.companyId),
        gte(sql`${employeePaymentRecords.createdAt}::date`, range.fromDate),
        lte(sql`${employeePaymentRecords.createdAt}::date`, range.toDate),
      ),
    )
    .orderBy(desc(employeePaymentRecords.createdAt));

  return rows.map((r) => ({
    ...r,
    grossAmount: fromMinor(toMinor(r.grossAmount)),
    deductionAmount: fromMinor(toMinor(r.deductionAmount)),
    advanceRecoveryAmount: fromMinor(toMinor(r.advanceRecoveryAmount)),
    netAmount: fromMinor(toMinor(r.netAmount)),
    paidAmount: fromMinor(toMinor(r.paidAmount)),
  }));
}
