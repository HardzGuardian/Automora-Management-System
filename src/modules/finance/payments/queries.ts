import "server-only";
import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  clients,
  companies,
  financeRefunds,
  financialAccounts,
  invoices,
  paymentAllocations,
  payments,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { subMoneyStr, parseSignedMinor } from "../validation";
import { requirePermission } from "@/lib/permissions";
import { requiresSecondConfirmer } from "@/modules/settings";
import { receiptListSchema, type ReceiptListInput, type ReceiptListQueryInput } from "./schemas";

export type ReceiptListRow = {
  id: string;
  clientId: string;
  clientName: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  accountId: string | null;
  accountName: string | null;
  isAdvance: boolean;
  currency: string;
  amount: string;
  allocatedTotal: string;
  unallocatedAmount: string;
  paymentDate: string;
  method: "bank_transfer" | "upi" | "cash" | "card" | "other";
  reference: string | null;
  status: "pending" | "confirmed" | "reversed";
};

export type ReceiptListDTO = { rows: ReceiptListRow[]; total: number; page: number; pageSize: number };

function parseInput(input: ReceiptListQueryInput): ReceiptListInput {
  const parsed = receiptListSchema.safeParse(input);
  if (!parsed.success) throw new DomainError("VALIDATION", "Receipt filters are invalid.", parsed.error.flatten());
  return parsed.data;
}

export async function listReceipts(actor: Actor, input: ReceiptListQueryInput = {}): Promise<ReceiptListDTO> {
  requirePermission(actor, "finance.payments.read");
  const filters = parseInput(input);
  const where = [eq(payments.companyId, actor.companyId)];

  if (filters.invoiceId) {
    where.push(
      sql`(${payments.invoiceId} = ${filters.invoiceId} OR EXISTS (SELECT 1 FROM ${paymentAllocations} pa WHERE pa.payment_id = ${payments.id} AND pa.invoice_id = ${filters.invoiceId}))`,
    );
  }
  if (filters.status) where.push(eq(payments.status, filters.status));
  if (filters.clientId) where.push(eq(payments.clientId, filters.clientId));
  if (filters.projectId) where.push(eq(invoices.projectId, filters.projectId));
  if (filters.accountId) where.push(eq(payments.accountId, filters.accountId));
  if (filters.isAdvance !== undefined) where.push(eq(payments.isAdvance, filters.isAdvance));

  const condition = and(...where);
  const [countRow] = await db
    .select({ value: count() })
    .from(payments)
    .leftJoin(invoices, and(eq(invoices.id, payments.invoiceId), eq(invoices.companyId, payments.companyId)))
    .where(condition);

  const rows = await db
    .select({
      id: payments.id,
      clientId: payments.clientId,
      clientName: clients.name,
      invoiceId: payments.invoiceId,
      invoiceNumber: invoices.invoiceNumber,
      accountId: payments.accountId,
      accountName: financialAccounts.name,
      isAdvance: payments.isAdvance,
      currency: sql<string>`COALESCE(${invoices.currency}, ${financialAccounts.currency}, ${companies.currency})`,
      amount: payments.amount,
      paymentDate: payments.paymentDate,
      method: payments.method,
      reference: payments.reference,
      status: payments.status,
    })
    .from(payments)
    .innerJoin(clients, and(eq(clients.id, payments.clientId), eq(clients.companyId, payments.companyId)))
    .innerJoin(companies, eq(companies.id, payments.companyId))
    .leftJoin(invoices, and(eq(invoices.id, payments.invoiceId), eq(invoices.companyId, payments.companyId)))
    .leftJoin(financialAccounts, eq(financialAccounts.id, payments.accountId))
    .where(condition)
    .orderBy(desc(payments.paymentDate), desc(payments.id))
    .limit(filters.pageSize)
    .offset((filters.page - 1) * filters.pageSize);

  const paymentIds = rows.map((r) => r.id);
  const allocTotals = new Map<string, string>();
  const refundTotals = new Map<string, string>();
  if (paymentIds.length > 0) {
    const allocRows = await db
      .select({
        paymentId: paymentAllocations.paymentId,
        total: sql<string>`COALESCE(SUM(${paymentAllocations.amount}::numeric), 0)::numeric`,
      })
      .from(paymentAllocations)
      .where(and(eq(paymentAllocations.companyId, actor.companyId), inArray(paymentAllocations.paymentId, paymentIds)))
      .groupBy(paymentAllocations.paymentId);
    for (const a of allocRows) allocTotals.set(a.paymentId, fromMinor(toMinor(a.total)));

    const refundRows = await db
      .select({
        paymentId: financeRefunds.paymentId,
        total: sql<string>`COALESCE(SUM(CASE WHEN ${financeRefunds.status} <> 'reversed' THEN ${financeRefunds.amount}::numeric ELSE 0 END), 0)::numeric`,
      })
      .from(financeRefunds)
      .where(and(eq(financeRefunds.companyId, actor.companyId), inArray(financeRefunds.paymentId, paymentIds)))
      .groupBy(financeRefunds.paymentId);
    for (const r of refundRows) {
      if (r.paymentId) refundTotals.set(r.paymentId, fromMinor(toMinor(r.total)));
    }
  }

  return {
    rows: rows.map((row) => {
      const amount = fromMinor(toMinor(row.amount));
      const allocatedTotal = allocTotals.get(row.id) ?? "0.00";
      const refundedTotal = refundTotals.get(row.id) ?? "0.00";
      const remaining = subMoneyStr(subMoneyStr(amount, allocatedTotal), refundedTotal);
      return {
        ...row,
        amount,
        allocatedTotal,
        unallocatedAmount: row.status === "reversed" ? "0.00" : parseSignedMinor(remaining) < 0 ? "0.00" : remaining,
      };
    }),
    total: countRow?.value ?? 0,
    page: filters.page,
    pageSize: filters.pageSize,
  };
}

export async function getReceiptDetail(
  actor: Actor,
  paymentId: string,
): Promise<
  ReceiptListRow & {
    notes: string | null;
    awaitingSecondPerson: boolean;
    allocations: Array<{ invoiceId: string; invoiceNumber: string | null; amount: string }>;
  }
> {
  requirePermission(actor, "finance.payments.read");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(paymentId)) {
    throw new DomainError("VALIDATION", "Receipt ID is invalid.");
  }

  const [receipt] = await db
    .select({
      id: payments.id,
      clientId: payments.clientId,
      clientName: clients.name,
      invoiceId: payments.invoiceId,
      invoiceNumber: invoices.invoiceNumber,
      accountId: payments.accountId,
      accountName: financialAccounts.name,
      isAdvance: payments.isAdvance,
      currency: sql<string>`COALESCE(${invoices.currency}, ${financialAccounts.currency}, ${companies.currency})`,
      amount: payments.amount,
      paymentDate: payments.paymentDate,
      method: payments.method,
      reference: payments.reference,
      status: payments.status,
      notes: payments.notes,
      createdBy: payments.createdBy,
    })
    .from(payments)
    .innerJoin(clients, and(eq(clients.id, payments.clientId), eq(clients.companyId, payments.companyId)))
    .innerJoin(companies, eq(companies.id, payments.companyId))
    .leftJoin(invoices, and(eq(invoices.id, payments.invoiceId), eq(invoices.companyId, payments.companyId)))
    .leftJoin(financialAccounts, eq(financialAccounts.id, payments.accountId))
    .where(and(eq(payments.id, paymentId), eq(payments.companyId, actor.companyId)))
    .limit(1);

  if (!receipt) throw new DomainError("PAYMENT_NOT_FOUND", "Receipt was not found.");

  const allocs = await db
    .select({
      invoiceId: paymentAllocations.invoiceId,
      invoiceNumber: invoices.invoiceNumber,
      amount: paymentAllocations.amount,
    })
    .from(paymentAllocations)
    .leftJoin(invoices, eq(invoices.id, paymentAllocations.invoiceId))
    .where(and(eq(paymentAllocations.companyId, actor.companyId), eq(paymentAllocations.paymentId, paymentId)));

  const allocatedMinor = allocs.reduce((sum, a) => sum + toMinor(a.amount), 0);
  const amount = fromMinor(toMinor(receipt.amount));
  const allocatedTotal = fromMinor(allocatedMinor);
  const unallocatedAmount =
    receipt.status === "reversed" ? "0.00" : subMoneyStr(amount, allocatedTotal);

  const { createdBy, ...row } = receipt;
  const awaitingSecondPerson =
    row.status === "pending" && createdBy === actor.userId && (await requiresSecondConfirmer(actor.companyId));

  return {
    ...row,
    amount,
    allocatedTotal,
    unallocatedAmount,
    awaitingSecondPerson,
    allocations: allocs.map((a) => ({ ...a, amount: fromMinor(toMinor(a.amount)) })),
  };
}

export async function listClientAdvances(actor: Actor, clientId?: string) {
  const res = await listReceipts(actor, { clientId, isAdvance: true, status: "confirmed", pageSize: 100 });
  return res.rows.filter((r) => toMinor(r.unallocatedAmount) > 0);
}
