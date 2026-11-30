import "server-only";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import { accountTransactions, companies, financialAccounts } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { addMoneyStr, formatSignedMoney, parseFinanceInput, requireAnyPermission, subMoneyStr } from "../validation";
import { computeAccountBalance, listAccountTransactions } from "../transactions/service";
import {
  createAccountSchema,
  updateAccountSchema,
  type CreateAccountInput,
  type UpdateAccountInput,
} from "./schemas";

export type FinancialAccountDTO = {
  id: string;
  name: string;
  code: string | null;
  type: "bank" | "cash" | "upi_wallet" | "credit_card" | "petty_cash" | "other";
  currency: string;
  openingBalance: string;
  openingBalanceDate: string | null;
  institutionName: string | null;
  accountNumberLast4: string | null;
  upiId: string | null;
  isDefault: boolean;
  isActive: boolean;
  inflowTotal: string;
  outflowTotal: string;
  currentBalance: string;
  unreconciledCount: number;
  lastTransactionDate: string | null;
};

function mapAccountRow(
  row: typeof financialAccounts.$inferSelect,
  agg?: { inflowTotal: string; outflowTotal: string; unreconciledCount: number; lastTransactionDate: string | null },
): FinancialAccountDTO {
  const opening = formatSignedMoney(row.openingBalance);
  const inflowTotal = formatSignedMoney(agg?.inflowTotal ?? "0");
  const outflowTotal = formatSignedMoney(agg?.outflowTotal ?? "0");
  const currentBalance = subMoneyStr(addMoneyStr(opening, inflowTotal), outflowTotal);
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    type: row.type,
    currency: row.currency,
    openingBalance: opening,
    openingBalanceDate: row.openingBalanceDate,
    institutionName: row.institutionName,
    accountNumberLast4: row.accountNumberLast4,
    upiId: row.upiId,
    isDefault: row.isDefault,
    isActive: row.isActive,
    inflowTotal,
    outflowTotal,
    currentBalance,
    unreconciledCount: agg?.unreconciledCount ?? 0,
    lastTransactionDate: agg?.lastTransactionDate ?? null,
  };
}

export async function listFinancialAccounts(
  actor: Actor,
  opts: { includeInactive?: boolean } = {},
): Promise<FinancialAccountDTO[]> {
  requireAnyPermission(actor, [
    "finance.accounts.read",
    "finance.accounts.manage",
    "finance.payments.read",
    "finance.expenses.read",
    "finance.transactions.read",
    "finance.reports.read",
  ]);

  const filters = [eq(financialAccounts.companyId, actor.companyId)];
  if (!opts.includeInactive) filters.push(eq(financialAccounts.isActive, true));

  const accounts = await db
    .select()
    .from(financialAccounts)
    .where(and(...filters))
    .orderBy(desc(financialAccounts.isDefault), asc(financialAccounts.name));

  if (accounts.length === 0) return [];

  const aggRows = await db
    .select({
      accountId: accountTransactions.accountId,
      inflowTotal: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'inflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      outflowTotal: sql<string>`COALESCE(SUM(CASE WHEN ${accountTransactions.direction} = 'outflow' THEN ${accountTransactions.amount}::numeric ELSE 0 END), 0)::numeric`,
      unreconciledCount: sql<number>`COUNT(*) FILTER (WHERE ${accountTransactions.isReconciled} = false AND ${accountTransactions.status} = 'posted' AND ${accountTransactions.reversalOfId} IS NULL)::int`,
      lastTransactionDate: sql<string | null>`MAX(${accountTransactions.transactionDate})`,
    })
    .from(accountTransactions)
    .where(eq(accountTransactions.companyId, actor.companyId))
    .groupBy(accountTransactions.accountId);

  const aggMap = new Map(aggRows.map((a) => [a.accountId, a]));
  return accounts.map((a) => mapAccountRow(a, aggMap.get(a.id)));
}

export async function getFinancialAccountDetail(actor: Actor, accountId: string) {
  requireAnyPermission(actor, ["finance.accounts.read", "finance.accounts.manage", "finance.transactions.read"]);

  const [account] = await db
    .select()
    .from(financialAccounts)
    .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.id, accountId)));
  if (!account) throw new DomainError("NOT_FOUND", "Financial account not found.");

  const bal = await computeAccountBalance(db, actor.companyId, account.id);
  const recentTxns = await listAccountTransactions(actor, { accountId: account.id, page: 1, pageSize: 25 });
  return {
    account: mapAccountRow(account, {
      inflowTotal: bal.inflowTotal,
      outflowTotal: bal.outflowTotal,
      unreconciledCount: recentTxns.rows.filter((t) => !t.isReconciled && t.status === "posted" && !t.reversalOfId).length,
      lastTransactionDate: recentTxns.rows[0]?.transactionDate ?? null,
    }),
    recentTransactions: recentTxns.rows,
  };
}

export async function createFinancialAccount(actor: Actor, rawInput: CreateAccountInput): Promise<FinancialAccountDTO> {
  requirePermission(actor, "finance.accounts.manage");
  const input = parseFinanceInput(createAccountSchema, rawInput, "Account");

  const created = await withTransaction(async (tx) => {
    const [company] = await tx
      .select({ currency: companies.currency })
      .from(companies)
      .where(eq(companies.id, actor.companyId));
    if (!company) throw new DomainError("NOT_FOUND", "Company not found.");

    const [dup] = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.name, input.name)));
    if (dup) throw new DomainError("CONFLICT", `An account named "${input.name}" already exists.`);

    const existingAccounts = await tx
      .select({ id: financialAccounts.id })
      .from(financialAccounts)
      .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.isActive, true)));

    const shouldBeDefault = input.isDefault || existingAccounts.length === 0;
    if (shouldBeDefault) {
      await tx
        .update(financialAccounts)
        .set({ isDefault: false, updatedAt: new Date(), updatedBy: actor.userId })
        .where(eq(financialAccounts.companyId, actor.companyId));
    }

    const [row] = await tx
      .insert(financialAccounts)
      .values({
        companyId: actor.companyId,
        name: input.name,
        code: input.code || null,
        type: input.type,
        currency: company.currency,
        openingBalance: formatSignedMoney(input.openingBalance),
        openingBalanceDate: input.openingBalanceDate ?? null,
        institutionName: input.institutionName || null,
        accountNumberLast4: input.accountNumberLast4 || null,
        upiId: input.upiId || null,
        isDefault: shouldBeDefault,
        isActive: true,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    await audit.record(tx, {
      actor,
      entity: "financial_account",
      entityId: row.id,
      action: "finance.account.created",
      after: { name: row.name, type: row.type, openingBalance: row.openingBalance, isDefault: row.isDefault },
    });

    return row;
  });

  return mapAccountRow(created);
}

export async function updateFinancialAccount(
  actor: Actor,
  accountId: string,
  rawInput: UpdateAccountInput,
): Promise<FinancialAccountDTO> {
  requirePermission(actor, "finance.accounts.manage");
  const input = parseFinanceInput(updateAccountSchema, rawInput, "Account update");

  const updated = await withTransaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.id, accountId)))
      .for("update");
    if (!before) throw new DomainError("NOT_FOUND", "Financial account not found.");

    if (input.name && input.name !== before.name) {
      const [dup] = await tx
        .select({ id: financialAccounts.id })
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.companyId, actor.companyId),
            eq(financialAccounts.name, input.name),
            ne(financialAccounts.id, accountId),
          ),
        );
      if (dup) throw new DomainError("CONFLICT", `An account named "${input.name}" already exists.`);
    }

    if (input.isActive === false) {
      const otherActive = await tx
        .select({ id: financialAccounts.id })
        .from(financialAccounts)
        .where(
          and(
            eq(financialAccounts.companyId, actor.companyId),
            eq(financialAccounts.isActive, true),
            ne(financialAccounts.id, accountId),
          ),
        );
      if (otherActive.length === 0) {
        throw new DomainError("CONFLICT", "Cannot deactivate the only active financial account.");
      }
      if (before.isDefault && input.isDefault !== false) {
        await tx
          .update(financialAccounts)
          .set({ isDefault: true })
          .where(eq(financialAccounts.id, otherActive[0].id));
      }
    }

    if (input.isDefault === true) {
      await tx
        .update(financialAccounts)
        .set({ isDefault: false, updatedAt: new Date(), updatedBy: actor.userId })
        .where(and(eq(financialAccounts.companyId, actor.companyId), ne(financialAccounts.id, accountId)));
    }

    const [after] = await tx
      .update(financialAccounts)
      .set({
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.code !== undefined ? { code: input.code || null } : {}),
        ...(input.type !== undefined ? { type: input.type } : {}),
        ...(input.openingBalance !== undefined ? { openingBalance: formatSignedMoney(input.openingBalance) } : {}),
        ...(input.openingBalanceDate !== undefined ? { openingBalanceDate: input.openingBalanceDate } : {}),
        ...(input.institutionName !== undefined ? { institutionName: input.institutionName || null } : {}),
        ...(input.accountNumberLast4 !== undefined ? { accountNumberLast4: input.accountNumberLast4 || null } : {}),
        ...(input.upiId !== undefined ? { upiId: input.upiId || null } : {}),
        ...(input.isDefault !== undefined ? { isDefault: input.isDefault } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive, archivedAt: input.isActive ? null : new Date() } : {}),
        updatedAt: new Date(),
        updatedBy: actor.userId,
      })
      .where(eq(financialAccounts.id, accountId))
      .returning();

    await audit.record(tx, {
      actor,
      entity: "financial_account",
      entityId: accountId,
      action: "finance.account.updated",
      before: { name: before.name, type: before.type, openingBalance: before.openingBalance, isActive: before.isActive, isDefault: before.isDefault },
      after: { name: after.name, type: after.type, openingBalance: after.openingBalance, isActive: after.isActive, isDefault: after.isDefault },
    });

    return after;
  });

  const bal = await computeAccountBalance(db, actor.companyId, updated.id);
  return mapAccountRow(updated, {
    inflowTotal: bal.inflowTotal,
    outflowTotal: bal.outflowTotal,
    unreconciledCount: 0,
    lastTransactionDate: null,
  });
}
