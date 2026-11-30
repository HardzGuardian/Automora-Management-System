import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { clients, financeRefunds, invoices, paymentAllocations, payments } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { todayInTz } from "@/lib/dates";
import { fromMinor, toMinor } from "@/lib/money";
import { addMoneyStr, parseSignedMinor, requireAnyPermission, subMoneyStr } from "../validation";

export type AgingBucketTotals = {
  notDue: string;
  days1To30: string;
  days31To60: string;
  days61To90: string;
  days90Plus: string;
  totalOutstanding: string;
};

export type ClientReceivablesAgingRow = AgingBucketTotals & {
  clientId: string;
  clientName: string;
  invoiceCount: number;
  unallocatedAdvances: string;
  netReceivable: string;
};

export type ReceivablesAgingDTO = {
  asOfDate: string;
  totals: AgingBucketTotals & { totalUnallocatedAdvances: string; netReceivable: string };
  clients: ClientReceivablesAgingRow[];
  invoices: Array<{
    invoiceId: string;
    invoiceNumber: string | null;
    clientId: string;
    clientName: string;
    issueDate: string | null;
    dueDate: string | null;
    total: string;
    paid: string;
    outstanding: string;
    daysOverdue: number;
    bucket: "notDue" | "days1To30" | "days31To60" | "days61To90" | "days90Plus";
  }>;
};

function diffDays(laterYmd: string, earlierYmd: string): number {
  const ms = Date.parse(`${laterYmd}T00:00:00Z`) - Date.parse(`${earlierYmd}T00:00:00Z`);
  return Math.floor(ms / 86_400_000);
}

export async function getReceivablesAging(actor: Actor, asOfDate?: string): Promise<ReceivablesAgingDTO> {
  requireAnyPermission(actor, ["finance.invoices.read", "finance.payments.read", "finance.reports.read"]);
  const today = asOfDate && /^\d{4}-\d{2}-\d{2}$/.test(asOfDate) ? asOfDate : todayInTz(actor.timezone);

  const confirmedPaidExpr = sql<string>`COALESCE(SUM(CASE WHEN ${payments.id} IS NOT NULL THEN ${paymentAllocations.amount}::numeric ELSE 0 END), 0)::numeric`;

  const invoiceRows = await db
    .select({
      invoiceId: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      clientId: invoices.clientId,
      clientName: clients.name,
      issueDate: invoices.issueDate,
      dueDate: invoices.dueDate,
      total: invoices.total,
      paid: confirmedPaidExpr,
    })
    .from(invoices)
    .innerJoin(clients, and(eq(clients.id, invoices.clientId), eq(clients.companyId, invoices.companyId)))
    .leftJoin(
      paymentAllocations,
      and(eq(paymentAllocations.invoiceId, invoices.id), eq(paymentAllocations.companyId, invoices.companyId)),
    )
    .leftJoin(
      payments,
      and(
        eq(payments.id, paymentAllocations.paymentId),
        eq(payments.companyId, invoices.companyId),
        eq(payments.status, "confirmed"),
        isNull(payments.reversedAt),
      ),
    )
    .where(and(eq(invoices.companyId, actor.companyId), eq(invoices.status, "issued")))
    .groupBy(
      invoices.id,
      invoices.invoiceNumber,
      invoices.clientId,
      clients.name,
      invoices.issueDate,
      invoices.dueDate,
      invoices.total,
    );

  // Compute unallocated advances per client = SUM(confirmed non-reversed payments) - SUM(their paymentAllocations) - SUM(non-reversed refunds linked to payments)
  const clientPaymentSums = await db
    .select({
      clientId: payments.clientId,
      clientName: clients.name,
      confirmedTotal: sql<string>`COALESCE(SUM(CASE WHEN ${payments.status} = 'confirmed' AND ${payments.reversedAt} IS NULL THEN ${payments.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(payments)
    .innerJoin(clients, and(eq(clients.id, payments.clientId), eq(clients.companyId, payments.companyId)))
    .where(eq(payments.companyId, actor.companyId))
    .groupBy(payments.clientId, clients.name);

  const clientAllocSums = await db
    .select({
      clientId: payments.clientId,
      allocatedTotal: sql<string>`COALESCE(SUM(${paymentAllocations.amount}::numeric), 0)::numeric`,
    })
    .from(paymentAllocations)
    .innerJoin(
      payments,
      and(
        eq(payments.id, paymentAllocations.paymentId),
        eq(payments.companyId, paymentAllocations.companyId),
        eq(payments.status, "confirmed"),
        isNull(payments.reversedAt),
      ),
    )
    .where(eq(paymentAllocations.companyId, actor.companyId))
    .groupBy(payments.clientId);

  const clientRefundSums = await db
    .select({
      clientId: financeRefunds.clientId,
      refundedTotal: sql<string>`COALESCE(SUM(CASE WHEN ${financeRefunds.status} <> 'reversed' AND ${financeRefunds.paymentId} IS NOT NULL THEN ${financeRefunds.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(financeRefunds)
    .where(and(eq(financeRefunds.companyId, actor.companyId), eq(financeRefunds.direction, "client_refund")))
    .groupBy(financeRefunds.clientId);

  const allocMap = new Map(clientAllocSums.map((r) => [r.clientId, r.allocatedTotal]));
  const refundMap = new Map(clientRefundSums.map((r) => [r.clientId!, r.refundedTotal]));
  const clientMap = new Map<string, ClientReceivablesAgingRow>();

  const emptyClientRow = (clientId: string, clientName: string): ClientReceivablesAgingRow => ({
    clientId,
    clientName,
    invoiceCount: 0,
    notDue: "0.00",
    days1To30: "0.00",
    days31To60: "0.00",
    days61To90: "0.00",
    days90Plus: "0.00",
    totalOutstanding: "0.00",
    unallocatedAdvances: "0.00",
    netReceivable: "0.00",
  });

  for (const cp of clientPaymentSums) {
    const alloc = allocMap.get(cp.clientId) ?? "0";
    const ref = refundMap.get(cp.clientId) ?? "0";
    const advMinor = Math.max(0, parseSignedMinor(subMoneyStr(subMoneyStr(cp.confirmedTotal, alloc), ref)));
    if (advMinor > 0) {
      const row = emptyClientRow(cp.clientId, cp.clientName);
      row.unallocatedAdvances = fromMinor(advMinor);
      clientMap.set(cp.clientId, row);
    }
  }

  const agingInvoices: ReceivablesAgingDTO["invoices"] = [];
  for (const inv of invoiceRows) {
    const total = fromMinor(toMinor(inv.total));
    const paid = fromMinor(toMinor(inv.paid));
    const outstandingMinor = Math.max(0, toMinor(total) - toMinor(paid));
    if (outstandingMinor <= 0) continue;

    const outstanding = fromMinor(outstandingMinor);
    const daysOverdue = inv.dueDate ? Math.max(0, diffDays(today, inv.dueDate)) : 0;
    const bucket: ReceivablesAgingDTO["invoices"][number]["bucket"] =
      daysOverdue <= 0
        ? "notDue"
        : daysOverdue <= 30
          ? "days1To30"
          : daysOverdue <= 60
            ? "days31To60"
            : daysOverdue <= 90
              ? "days61To90"
              : "days90Plus";

    agingInvoices.push({
      invoiceId: inv.invoiceId,
      invoiceNumber: inv.invoiceNumber,
      clientId: inv.clientId,
      clientName: inv.clientName,
      issueDate: inv.issueDate,
      dueDate: inv.dueDate,
      total,
      paid,
      outstanding,
      daysOverdue,
      bucket,
    });

    const cRow = clientMap.get(inv.clientId) ?? emptyClientRow(inv.clientId, inv.clientName);
    cRow.invoiceCount += 1;
    cRow[bucket] = addMoneyStr(cRow[bucket], outstanding);
    cRow.totalOutstanding = addMoneyStr(cRow.totalOutstanding, outstanding);
    clientMap.set(inv.clientId, cRow);
  }

  const totals: ReceivablesAgingDTO["totals"] = {
    notDue: "0.00",
    days1To30: "0.00",
    days31To60: "0.00",
    days61To90: "0.00",
    days90Plus: "0.00",
    totalOutstanding: "0.00",
    totalUnallocatedAdvances: "0.00",
    netReceivable: "0.00",
  };

  const clientList = [...clientMap.values()].map((c) => {
    c.netReceivable = subMoneyStr(c.totalOutstanding, c.unallocatedAdvances);
    totals.notDue = addMoneyStr(totals.notDue, c.notDue);
    totals.days1To30 = addMoneyStr(totals.days1To30, c.days1To30);
    totals.days31To60 = addMoneyStr(totals.days31To60, c.days31To60);
    totals.days61To90 = addMoneyStr(totals.days61To90, c.days61To90);
    totals.days90Plus = addMoneyStr(totals.days90Plus, c.days90Plus);
    totals.totalOutstanding = addMoneyStr(totals.totalOutstanding, c.totalOutstanding);
    totals.totalUnallocatedAdvances = addMoneyStr(totals.totalUnallocatedAdvances, c.unallocatedAdvances);
    return c;
  });

  totals.netReceivable = subMoneyStr(totals.totalOutstanding, totals.totalUnallocatedAdvances);
  clientList.sort((a, b) => toMinor(b.totalOutstanding) - toMinor(a.totalOutstanding));

  return { asOfDate: today, totals, clients: clientList, invoices: agingInvoices };
}
