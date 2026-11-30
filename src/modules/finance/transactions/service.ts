import "server-only";
import { and, asc, desc, eq, gte, ilike, isNull, lte, or, sql } from "drizzle-orm";
import { db, type Tx } from "@/db";
import {
  accountTransactions,
  clients,
  companies,
  employees,
  expenseCategories,
  financialAccounts,
  payees,
  projects,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { nextCode } from "@/lib/codes";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { addMoneyStr, formatSignedMoney, parseFinanceInput, requireAnyPermission, subMoneyStr } from "../validation";
import {
  transactionListSchema,
  type TransactionListQueryInput,
} from "./schemas";

export type AccountTransactionDirection = "inflow" | "outflow";
export type AccountTransactionCategory =
  | "invoice_receipt"
  | "client_advance"
  | "expense_payment"
  | "partner_reimbursement"
  | "employee_payment"
  | "client_refund"
  | "payee_refund"
  | "transfer_in"
  | "transfer_out"
  | "opening_balance"
  | "adjustment";

export type PostAccountMovementInput = {
  companyId: string;
  accountId?: string | null;
  direction: AccountTransactionDirection;
  category: AccountTransactionCategory;
  amount: string;
  currency?: string;
  transactionDate: string;
  method?: "bank_transfer" | "upi" | "cash" | "card" | "other" | null;
  reference?: string | null;
  counterpartyName?: string | null;
  description: string;
  sourceType: string;
  sourceId: string;
  clientId?: string | null;
  projectId?: string | null;
  payeeId?: string | null;
  employeeId?: string | null;
  categoryId?: string | null;
  actorUserId?: string | null;
};

export type ReverseAccountMovementInput = {
  companyId: string;
  sourceType: string;
  sourceId: string;
  direction?: AccountTransactionDirection;
  reversedByUserId: string;
  reason: string;
  transactionDate?: string;
};

export type AccountTransactionRow = {
  id: string;
  transactionCode: string;
  accountId: string;
  accountName: string;
  direction: AccountTransactionDirection;
  category: AccountTransactionCategory;
  amount: string;
  currency: string;
  transactionDate: string;
  postedAt: Date;
  method: string | null;
  reference: string | null;
  counterpartyName: string | null;
  description: string;
  sourceType: string;
  sourceId: string;
  clientId: string | null;
  clientName: string | null;
  projectId: string | null;
  projectName: string | null;
  payeeId: string | null;
  payeeName: string | null;
  employeeId: string | null;
  employeeName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  status: "posted" | "reversed";
  reversalOfId: string | null;
  reversedAt: Date | null;
  reverseReason: string | null;
  isReconciled: boolean;
  reconciledAt: Date | null;
};

export type TransactionRegisterDTO = {
  rows: AccountTransactionRow[];
  total: number;
  page: number;
  pageSize: number;
  totals: {
    inflowTotal: string;
    outflowTotal: string;
    netCashFlow: string;
  };
};

/**
 * Ensures the company has at least one active financial account, creating a default "Primary Account"
 * if needed (for freshly created test companies or migrations).
 */
export async function ensureDefaultAccount(tx: Tx, companyId: string, actorUserId?: string | null) {
  const [existing] = await tx
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.companyId, companyId), eq(financialAccounts.isActive, true)))
    .orderBy(desc(financialAccounts.isDefault), asc(financialAccounts.createdAt))
    .limit(1);
  if (existing) return existing;

  const [company] = await tx
    .select({ currency: companies.currency })
    .from(companies)
    .where(eq(companies.id, companyId));
  if (!company) throw new DomainError("NOT_FOUND", "Company not found.");

  await tx
    .insert(financialAccounts)
    .values({
      companyId,
      name: "Primary Account",
      type: "bank",
      currency: company.currency,
      openingBalance: "0",
      isDefault: true,
      isActive: true,
      createdBy: actorUserId ?? null,
      updatedBy: actorUserId ?? null,
    })
    .onConflictDoNothing({ target: [financialAccounts.companyId, financialAccounts.name] });

  const [created] = await tx
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.companyId, companyId), eq(financialAccounts.isActive, true)))
    .orderBy(desc(financialAccounts.isDefault), asc(financialAccounts.createdAt))
    .limit(1);
  if (!created) throw new DomainError("INTERNAL", "Could not provision default company account.");
  return created;
}

export async function resolveAccountForMovement(
  tx: Tx,
  companyId: string,
  accountId?: string | null,
  actorUserId?: string | null,
) {
  if (!accountId) return ensureDefaultAccount(tx, companyId, actorUserId);

  const [account] = await tx
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.id, accountId), eq(financialAccounts.companyId, companyId)));
  if (!account) throw new DomainError("NOT_FOUND", "Financial account not found.");
  if (!account.isActive || account.archivedAt) {
    throw new DomainError("CONFLICT", `Account "${account.name}" is inactive and cannot record new movements.`);
  }
  return account;
}

/**
 * Posts an immutable movement entry to the unified `account_transactions` register.
 * Idempotent per (companyId, sourceType, sourceId, direction) for non-reversal postings.
 */
export async function postAccountMovement(tx: Tx, input: PostAccountMovementInput) {
  if (toMinor(input.amount) <= 0) {
    throw new DomainError("VALIDATION", "Account movement amount must be positive.");
  }

  const [existing] = await tx
    .select()
    .from(accountTransactions)
    .where(
      and(
        eq(accountTransactions.companyId, input.companyId),
        eq(accountTransactions.sourceType, input.sourceType),
        eq(accountTransactions.sourceId, input.sourceId),
        eq(accountTransactions.direction, input.direction),
        isNull(accountTransactions.reversalOfId),
      ),
    );
  if (existing) return existing;

  const account = await resolveAccountForMovement(tx, input.companyId, input.accountId, input.actorUserId);
  const transactionCode = await nextCode(tx, input.companyId, "TXN");
  const normalizedAmount = fromMinor(toMinor(input.amount));

  const [row] = await tx
    .insert(accountTransactions)
    .values({
      companyId: input.companyId,
      transactionCode,
      accountId: account.id,
      direction: input.direction,
      category: input.category,
      amount: normalizedAmount,
      currency: input.currency ?? account.currency,
      transactionDate: input.transactionDate,
      method: input.method ?? null,
      reference: input.reference ?? null,
      counterpartyName: input.counterpartyName ?? null,
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      clientId: input.clientId ?? null,
      projectId: input.projectId ?? null,
      payeeId: input.payeeId ?? null,
      employeeId: input.employeeId ?? null,
      categoryId: input.categoryId ?? null,
      status: "posted",
      createdBy: input.actorUserId ?? null,
      updatedBy: input.actorUserId ?? null,
    })
    .returning();

  return row;
}

/**
 * Reverses posted ledger movement(s) for a source event by marking the original row `reversed`
 * and inserting an explicit opposite-direction compensating row (`reversalOfId = original.id`).
 * Balance calculations sum ALL rows (`openingBalance + inflows - outflows`), preserving net zero effect.
 */
export async function reverseAccountMovement(tx: Tx, input: ReverseAccountMovementInput) {
  const filters = [
    eq(accountTransactions.companyId, input.companyId),
    eq(accountTransactions.sourceType, input.sourceType),
    eq(accountTransactions.sourceId, input.sourceId),
    isNull(accountTransactions.reversalOfId),
  ];
  if (input.direction) filters.push(eq(accountTransactions.direction, input.direction));

  const originals = await tx.select().from(accountTransactions).where(and(...filters));
  if (originals.length === 0) return [];

  const [company] = await tx
    .select({ timezone: companies.timezone })
    .from(companies)
    .where(eq(companies.id, input.companyId));
  const reversalDate = input.transactionDate ?? todayInTz(company?.timezone ?? "UTC");
  const now = new Date();
  const createdReversals = [];

  for (const original of originals) {
    const [existingRev] = await tx
      .select()
      .from(accountTransactions)
      .where(and(eq(accountTransactions.companyId, input.companyId), eq(accountTransactions.reversalOfId, original.id)));
    if (existingRev) {
      createdReversals.push(existingRev);
      continue;
    }

    await tx
      .update(accountTransactions)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: input.reversedByUserId,
        reverseReason: input.reason,
        updatedAt: now,
        updatedBy: input.reversedByUserId,
      })
      .where(eq(accountTransactions.id, original.id));

    const transactionCode = await nextCode(tx, input.companyId, "TXN");
    const oppositeDirection: AccountTransactionDirection = original.direction === "inflow" ? "outflow" : "inflow";

    const [reversal] = await tx
      .insert(accountTransactions)
      .values({
        companyId: input.companyId,
        transactionCode,
        accountId: original.accountId,
        direction: oppositeDirection,
        category: original.category,
        amount: original.amount,
        currency: original.currency,
        transactionDate: reversalDate,
        method: original.method,
        reference: original.reference,
        counterpartyName: original.counterpartyName,
        description: `Reversal of ${original.transactionCode}: ${original.description} (${input.reason})`,
        sourceType: original.sourceType,
        sourceId: original.sourceId,
        clientId: original.clientId,
        projectId: original.projectId,
        payeeId: original.payeeId,
        employeeId: original.employeeId,
        categoryId: original.categoryId,
        status: "posted",
        reversalOfId: original.id,
        createdBy: input.reversedByUserId,
        updatedBy: input.reversedByUserId,
      })
      .returning();

    createdReversals.push(reversal);
  }

  return createdReversals;
}

export async function computeAccountBalance(
  tx: Tx | typeof db,
  companyId: string,
  accountId: string,
  asOfDate?: string,
): Promise<{ openingBalance: string; inflowTotal: string; outflowTotal: string; currentBalance: string }> {
  const [account] = await tx
    .select({ openingBalance: financialAccounts.openingBalance })
    .from(financialAccounts)
    .where(and(eq(financialAccounts.companyId, companyId), eq(financialAccounts.id, accountId)));
  if (!account) throw new DomainError("NOT_FOUND", "Financial account not found.");

  const whereClauses = [eq(accountTransactions.companyId, companyId), eq(accountTransactions.accountId, accountId)];
  if (asOfDate) whereClauses.push(lte(accountTransactions.transactionDate, asOfDate));

  const [sums] = await tx
    .select({
      inflowTotal: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflowTotal: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(accountTransactions)
    .where(and(...whereClauses));

  const inflowTotal = fromMinor(toMinor(sums?.inflowTotal ?? "0"));
  const outflowTotal = fromMinor(toMinor(sums?.outflowTotal ?? "0"));
  const currentBalance = subMoneyStr(addMoneyStr(account.openingBalance, inflowTotal), outflowTotal);
  return {
    openingBalance: formatSignedMoney(account.openingBalance),
    inflowTotal,
    outflowTotal,
    currentBalance,
  };
}

function buildRegisterFilters(companyId: string, input: ReturnType<typeof transactionListSchema.parse>) {
  const filters = [eq(accountTransactions.companyId, companyId)];
  if (input.dateFrom) filters.push(gte(accountTransactions.transactionDate, input.dateFrom));
  if (input.dateTo) filters.push(lte(accountTransactions.transactionDate, input.dateTo));
  if (input.accountId) filters.push(eq(accountTransactions.accountId, input.accountId));
  if (input.direction) filters.push(eq(accountTransactions.direction, input.direction));
  if (input.category) filters.push(eq(accountTransactions.category, input.category));
  if (input.status) filters.push(eq(accountTransactions.status, input.status));
  if (input.clientId) filters.push(eq(accountTransactions.clientId, input.clientId));
  if (input.projectId) filters.push(eq(accountTransactions.projectId, input.projectId));
  if (input.payeeId) filters.push(eq(accountTransactions.payeeId, input.payeeId));
  if (input.employeeId) filters.push(eq(accountTransactions.employeeId, input.employeeId));
  if (input.minAmount) filters.push(gte(accountTransactions.amount, input.minAmount));
  if (input.maxAmount) filters.push(lte(accountTransactions.amount, input.maxAmount));
  if (input.reconciled === "reconciled") filters.push(eq(accountTransactions.isReconciled, true));
  if (input.reconciled === "unreconciled") filters.push(eq(accountTransactions.isReconciled, false));
  if (input.search) {
    const q = `%${input.search}%`;
    filters.push(
      or(
        ilike(accountTransactions.transactionCode, q),
        ilike(accountTransactions.description, q),
        ilike(accountTransactions.reference, q),
        ilike(accountTransactions.counterpartyName, q),
      )!,
    );
  }
  return and(...filters);
}

export async function listAccountTransactions(
  actor: Actor,
  rawInput: TransactionListQueryInput = {},
): Promise<TransactionRegisterDTO> {
  requireAnyPermission(actor, [
    "finance.transactions.read",
    "finance.accounts.read",
    "finance.reports.read",
  ]);
  const input = parseFinanceInput(transactionListSchema, rawInput, "Transaction register");
  const where = buildRegisterFilters(actor.companyId, input);
  const canViewEmployeePay = actor.permissions.has("finance.employee_payments.read");

  // Strict confidentiality: hide employee payroll names/descriptions unless user holds employee_payments.read
  const confidentialityFilter = canViewEmployeePay
    ? where
    : and(where, sql`${accountTransactions.category} <> 'employee_payment'`);

  const offset = (input.page - 1) * input.pageSize;

  const [countAndSum] = await db
    .select({
      total: sql<number>`COUNT(*)::int`,
      inflowTotal: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflowTotal: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
    })
    .from(accountTransactions)
    .where(confidentialityFilter);

  const rows = await db
    .select({
      id: accountTransactions.id,
      transactionCode: accountTransactions.transactionCode,
      accountId: accountTransactions.accountId,
      accountName: financialAccounts.name,
      direction: accountTransactions.direction,
      category: accountTransactions.category,
      amount: accountTransactions.amount,
      currency: accountTransactions.currency,
      transactionDate: accountTransactions.transactionDate,
      postedAt: accountTransactions.postedAt,
      method: accountTransactions.method,
      reference: accountTransactions.reference,
      counterpartyName: accountTransactions.counterpartyName,
      description: accountTransactions.description,
      sourceType: accountTransactions.sourceType,
      sourceId: accountTransactions.sourceId,
      clientId: accountTransactions.clientId,
      clientName: clients.name,
      projectId: accountTransactions.projectId,
      projectName: projects.name,
      payeeId: accountTransactions.payeeId,
      payeeName: payees.name,
      employeeId: accountTransactions.employeeId,
      employeeName: employees.fullName,
      categoryId: accountTransactions.categoryId,
      categoryName: expenseCategories.name,
      status: accountTransactions.status,
      reversalOfId: accountTransactions.reversalOfId,
      reversedAt: accountTransactions.reversedAt,
      reverseReason: accountTransactions.reverseReason,
      isReconciled: accountTransactions.isReconciled,
      reconciledAt: accountTransactions.reconciledAt,
    })
    .from(accountTransactions)
    .innerJoin(financialAccounts, eq(financialAccounts.id, accountTransactions.accountId))
    .leftJoin(clients, eq(clients.id, accountTransactions.clientId))
    .leftJoin(projects, eq(projects.id, accountTransactions.projectId))
    .leftJoin(payees, eq(payees.id, accountTransactions.payeeId))
    .leftJoin(employees, eq(employees.id, accountTransactions.employeeId))
    .leftJoin(expenseCategories, eq(expenseCategories.id, accountTransactions.categoryId))
    .where(confidentialityFilter)
    .orderBy(desc(accountTransactions.transactionDate), desc(accountTransactions.postedAt))
    .limit(input.pageSize)
    .offset(offset);

  const inflowTotal = fromMinor(toMinor(countAndSum?.inflowTotal ?? "0"));
  const outflowTotal = fromMinor(toMinor(countAndSum?.outflowTotal ?? "0"));

  return {
    rows: rows.map((r) => ({
      ...r,
      amount: fromMinor(toMinor(r.amount)),
    })),
    total: countAndSum?.total ?? 0,
    page: input.page,
    pageSize: input.pageSize,
    totals: {
      inflowTotal,
      outflowTotal,
      netCashFlow: subMoneyStr(inflowTotal, outflowTotal),
    },
  };
}

export async function exportAccountTransactionsCsv(actor: Actor, rawInput: TransactionListQueryInput = {}): Promise<string> {
  requirePermission(actor, "finance.reports.export");
  const data = await listAccountTransactions(actor, { ...rawInput, page: 1, pageSize: 200 });
  const escape = (val: string | null | undefined) => {
    const s = String(val ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = [
    "Code",
    "Date",
    "Account",
    "Direction",
    "Category",
    "Counterparty",
    "Description",
    "Method",
    "Reference",
    "Amount",
    "Currency",
    "Status",
    "Reconciled",
  ].join(",");
  const lines = data.rows.map((r) =>
    [
      r.transactionCode,
      r.transactionDate,
      r.accountName,
      r.direction,
      r.category,
      r.counterpartyName ?? r.clientName ?? r.payeeName ?? r.employeeName ?? "",
      r.description,
      r.method ?? "",
      r.reference ?? "",
      r.direction === "inflow" ? r.amount : `-${r.amount}`,
      r.currency,
      r.status,
      r.isReconciled ? "Yes" : "No",
    ]
      .map(escape)
      .join(","),
  );
  return [header, ...lines].join("\r\n");
}
