import "server-only";
import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { db, type Tx, withTransaction } from "@/db";
import {
  accountReconciliationLines,
  accountReconciliations,
  accountTransactions,
  financialAccounts,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { computeAccountBalance } from "../transactions/service";
import { addMoneyStr, parseFinanceInput, parseSignedMinor, requireAnyPermission, subMoneyStr } from "../validation";
import {
  completeReconciliationSchema,
  csvColumnMappingSchema,
  matchReconciliationLineSchema,
  startReconciliationSchema,
  type CsvColumnMappingInput,
  type MatchReconciliationLineInput,
  type StartReconciliationInput,
} from "./schemas";

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i]!;
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function normalizeStatementDate(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const slashMatch = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (slashMatch) {
    const [, first, second, year] = slashMatch;
    const p1 = Number(first);
    const p2 = Number(second);
    // Treat DD/MM/YYYY when day > 12 (or default DD/MM/YYYY)
    if (p1 > 12) return `${year}-${second}-${first}`;
    if (p2 > 12) return `${year}-${first}-${second}`;
    return `${year}-${second}-${first}`;
  }
  throw new DomainError("VALIDATION", `Invalid statement date "${raw}". Expected YYYY-MM-DD or DD/MM/YYYY.`);
}

function cleanAmount(raw: string | undefined): number {
  if (!raw) return 0;
  const normalized = raw.replace(/[₹$,\s]/g, "");
  if (!normalized) return 0;
  const num = Number(normalized);
  if (!Number.isFinite(num)) {
    throw new DomainError("VALIDATION", `Invalid statement amount "${raw}".`);
  }
  return num;
}

async function recalculateReconciliationTotals(tx: Tx, companyId: string, reconciliationId: string) {
  const [rec] = await tx
    .select()
    .from(accountReconciliations)
    .where(and(eq(accountReconciliations.companyId, companyId), eq(accountReconciliations.id, reconciliationId)));
  if (!rec) return;

  const lines = await tx
    .select()
    .from(accountReconciliationLines)
    .where(and(eq(accountReconciliationLines.companyId, companyId), eq(accountReconciliationLines.reconciliationId, reconciliationId)));

  let matchedNet = "0.00";
  for (const line of lines) {
    if (line.matchStatus !== "matched") continue;
    matchedNet = line.direction === "inflow" ? addMoneyStr(matchedNet, line.amount) : subMoneyStr(matchedNet, line.amount);
  }

  const expectedClosing = addMoneyStr(rec.statementOpeningBalance, matchedNet);
  const diff = subMoneyStr(rec.statementClosingBalance, expectedClosing);

  await tx
    .update(accountReconciliations)
    .set({
      matchedTotal: matchedNet,
      unreconciledDifference: diff,
      updatedAt: new Date(),
    })
    .where(eq(accountReconciliations.id, reconciliationId));
}

export async function listAccountReconciliations(actor: Actor, accountId?: string) {
  requireAnyPermission(actor, ["finance.accounts.read", "finance.reconcile.manage"]);
  const filters = [eq(accountReconciliations.companyId, actor.companyId)];
  if (accountId) filters.push(eq(accountReconciliations.accountId, accountId));

  return db
    .select({
      id: accountReconciliations.id,
      accountId: accountReconciliations.accountId,
      accountName: financialAccounts.name,
      statementStartDate: accountReconciliations.statementStartDate,
      statementEndDate: accountReconciliations.statementEndDate,
      statementOpeningBalance: accountReconciliations.statementOpeningBalance,
      statementClosingBalance: accountReconciliations.statementClosingBalance,
      bookBalanceSnapshot: accountReconciliations.bookBalanceSnapshot,
      matchedTotal: accountReconciliations.matchedTotal,
      unreconciledDifference: accountReconciliations.unreconciledDifference,
      status: accountReconciliations.status,
      completedAt: accountReconciliations.completedAt,
      notes: accountReconciliations.notes,
    })
    .from(accountReconciliations)
    .innerJoin(financialAccounts, eq(financialAccounts.id, accountReconciliations.accountId))
    .where(and(...filters))
    .orderBy(desc(accountReconciliations.statementEndDate), desc(accountReconciliations.createdAt));
}

export async function getReconciliationDetail(actor: Actor, reconciliationId: string) {
  requireAnyPermission(actor, ["finance.accounts.read", "finance.reconcile.manage"]);
  const [rec] = await db
    .select({
      id: accountReconciliations.id,
      accountId: accountReconciliations.accountId,
      accountName: financialAccounts.name,
      statementStartDate: accountReconciliations.statementStartDate,
      statementEndDate: accountReconciliations.statementEndDate,
      statementOpeningBalance: accountReconciliations.statementOpeningBalance,
      statementClosingBalance: accountReconciliations.statementClosingBalance,
      bookBalanceSnapshot: accountReconciliations.bookBalanceSnapshot,
      matchedTotal: accountReconciliations.matchedTotal,
      unreconciledDifference: accountReconciliations.unreconciledDifference,
      status: accountReconciliations.status,
      completedAt: accountReconciliations.completedAt,
      notes: accountReconciliations.notes,
    })
    .from(accountReconciliations)
    .innerJoin(financialAccounts, eq(financialAccounts.id, accountReconciliations.accountId))
    .where(and(eq(accountReconciliations.companyId, actor.companyId), eq(accountReconciliations.id, reconciliationId)));
  if (!rec) throw new DomainError("NOT_FOUND", "Reconciliation session not found.");

  const lines = await db
    .select()
    .from(accountReconciliationLines)
    .where(and(eq(accountReconciliationLines.companyId, actor.companyId), eq(accountReconciliationLines.reconciliationId, reconciliationId)))
    .orderBy(asc(accountReconciliationLines.lineDate), asc(accountReconciliationLines.createdAt));

  const candidateTransactions = await db
    .select()
    .from(accountTransactions)
    .where(
      and(
        eq(accountTransactions.companyId, actor.companyId),
        eq(accountTransactions.accountId, rec.accountId),
        gte(accountTransactions.transactionDate, rec.statementStartDate),
        lte(accountTransactions.transactionDate, rec.statementEndDate),
      ),
    )
    .orderBy(asc(accountTransactions.transactionDate));

  return { reconciliation: rec, lines, candidateTransactions };
}

export async function startAccountReconciliation(actor: Actor, rawInput: StartReconciliationInput) {
  requirePermission(actor, "finance.reconcile.manage");
  const input = parseFinanceInput(startReconciliationSchema, rawInput, "Reconciliation");

  return withTransaction(async (tx) => {
    const [account] = await tx
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.id, input.accountId)));
    if (!account) throw new DomainError("NOT_FOUND", "Financial account not found.");

    const bal = await computeAccountBalance(tx, actor.companyId, account.id, input.statementEndDate);
    const opening = fromMinor(parseSignedMinor(input.statementOpeningBalance));
    const closing = fromMinor(parseSignedMinor(input.statementClosingBalance));
    const diff = subMoneyStr(closing, opening);

    const [rec] = await tx
      .insert(accountReconciliations)
      .values({
        companyId: actor.companyId,
        accountId: account.id,
        statementStartDate: input.statementStartDate,
        statementEndDate: input.statementEndDate,
        statementOpeningBalance: opening,
        statementClosingBalance: closing,
        bookBalanceSnapshot: bal.currentBalance,
        matchedTotal: "0.00",
        unreconciledDifference: diff,
        status: "in_progress",
        notes: input.notes ?? null,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    await audit.record(tx, {
      actor,
      entity: "account_reconciliation",
      entityId: rec.id,
      action: "finance.reconciliation.started",
      after: { accountId: account.id, start: input.statementStartDate, end: input.statementEndDate },
    });

    return rec;
  });
}

export async function importStatementCsvLines(
  actor: Actor,
  reconciliationId: string,
  csvContent: string,
  rawMapping: CsvColumnMappingInput,
) {
  requirePermission(actor, "finance.reconcile.manage");
  const mapping = parseFinanceInput(csvColumnMappingSchema, rawMapping, "CSV mapping");
  const rows = parseCsvRows(csvContent);
  if (rows.length < 2) {
    throw new DomainError("VALIDATION", "CSV must contain a header row and at least one statement line.");
  }

  const headers = rows[0]!.map((h) => h.trim().toLowerCase());
  const idx = (name?: string) => (name ? headers.indexOf(name.trim().toLowerCase()) : -1);
  const dateIdx = idx(mapping.dateColumn);
  const descIdx = idx(mapping.descriptionColumn);
  const refIdx = idx(mapping.referenceColumn);
  const amtIdx = idx(mapping.amountColumn);
  const debitIdx = idx(mapping.debitColumn);
  const creditIdx = idx(mapping.creditColumn);

  if (dateIdx < 0 || descIdx < 0) {
    throw new DomainError("VALIDATION", "Mapped date or description column was not found in CSV headers.");
  }
  if (mapping.amountMode === "signed" && amtIdx < 0) {
    throw new DomainError("VALIDATION", "Mapped signed amount column was not found in CSV headers.");
  }
  if (mapping.amountMode === "split_debit_credit" && debitIdx < 0 && creditIdx < 0) {
    throw new DomainError("VALIDATION", "Mapped debit/credit columns were not found in CSV headers.");
  }

  return withTransaction(async (tx) => {
    const [rec] = await tx
      .select()
      .from(accountReconciliations)
      .where(and(eq(accountReconciliations.companyId, actor.companyId), eq(accountReconciliations.id, reconciliationId)))
      .for("update");
    if (!rec) throw new DomainError("NOT_FOUND", "Reconciliation session not found.");
    if (rec.status === "completed") throw new DomainError("CONFLICT", "Cannot import lines into a completed reconciliation.");

    // Load unreconciled transactions in +/- 5 days for auto-suggesting exact reference/amount matches
    const txns = await tx
      .select()
      .from(accountTransactions)
      .where(
        and(
          eq(accountTransactions.companyId, actor.companyId),
          eq(accountTransactions.accountId, rec.accountId),
          eq(accountTransactions.isReconciled, false),
          eq(accountTransactions.status, "posted"),
        ),
      );

    const usedTxnIds = new Set<string>();
    const toInsert: Array<typeof accountReconciliationLines.$inferInsert> = [];

    for (let i = 1; i < rows.length; i += 1) {
      const cells = rows[i]!;
      const lineDate = normalizeStatementDate(cells[dateIdx] ?? "");
      const description = cells[descIdx] || "Statement line";
      const reference = refIdx >= 0 ? cells[refIdx] || null : null;

      let signedVal = 0;
      if (mapping.amountMode === "signed") {
        signedVal = cleanAmount(cells[amtIdx]);
      } else {
        const credit = creditIdx >= 0 ? cleanAmount(cells[creditIdx]) : 0;
        const debit = debitIdx >= 0 ? cleanAmount(cells[debitIdx]) : 0;
        signedVal = credit > 0 ? credit : -debit;
      }

      if (signedVal === 0) continue;
      const direction = signedVal > 0 ? "inflow" : "outflow";
      const absAmount = fromMinor(Math.round(Math.abs(signedVal) * 100));

      // Attempt exact match by direction + amount + (reference match or exact date)
      const match = txns.find(
        (t) =>
          !usedTxnIds.has(t.id) &&
          t.direction === direction &&
          fromMinor(toMinor(t.amount)) === absAmount &&
          ((reference && t.reference && t.reference.toLowerCase() === reference.toLowerCase()) ||
            t.transactionDate === lineDate),
      );

      if (match) {
        usedTxnIds.add(match.id);
        await tx
          .update(accountTransactions)
          .set({ isReconciled: true, reconciledAt: new Date(), reconciliationId: rec.id })
          .where(eq(accountTransactions.id, match.id));
      }

      toInsert.push({
        companyId: actor.companyId,
        reconciliationId: rec.id,
        lineDate,
        description,
        reference,
        amount: absAmount,
        direction,
        matchedTransactionId: match?.id ?? null,
        matchStatus: match ? "matched" : "unmatched",
      });
    }

    if (toInsert.length > 0) {
      await tx.insert(accountReconciliationLines).values(toInsert);
    }

    await recalculateReconciliationTotals(tx, actor.companyId, rec.id);
    return { imported: toInsert.length, autoMatched: usedTxnIds.size };
  });
}

export async function matchReconciliationLine(actor: Actor, rawInput: MatchReconciliationLineInput) {
  requirePermission(actor, "finance.reconcile.manage");
  const input = parseFinanceInput(matchReconciliationLineSchema, rawInput, "Match reconciliation line");

  return withTransaction(async (tx) => {
    const [rec] = await tx
      .select()
      .from(accountReconciliations)
      .where(and(eq(accountReconciliations.companyId, actor.companyId), eq(accountReconciliations.id, input.reconciliationId)))
      .for("update");
    if (!rec) throw new DomainError("NOT_FOUND", "Reconciliation session not found.");
    if (rec.status === "completed") throw new DomainError("CONFLICT", "Reconciliation is already completed.");

    const [line] = await tx
      .select()
      .from(accountReconciliationLines)
      .where(
        and(
          eq(accountReconciliationLines.companyId, actor.companyId),
          eq(accountReconciliationLines.reconciliationId, input.reconciliationId),
          eq(accountReconciliationLines.id, input.lineId),
        ),
      )
      .for("update");
    if (!line) throw new DomainError("NOT_FOUND", "Statement line not found.");

    if (line.matchedTransactionId && line.matchedTransactionId !== input.matchedTransactionId) {
      await tx
        .update(accountTransactions)
        .set({ isReconciled: false, reconciledAt: null, reconciliationId: null })
        .where(eq(accountTransactions.id, line.matchedTransactionId));
    }

    if (input.matchStatus === "matched") {
      if (!input.matchedTransactionId) {
        throw new DomainError("VALIDATION", "Select a book transaction to match.");
      }
      const [txn] = await tx
        .select()
        .from(accountTransactions)
        .where(and(eq(accountTransactions.companyId, actor.companyId), eq(accountTransactions.id, input.matchedTransactionId)));
      if (!txn) throw new DomainError("NOT_FOUND", "Book transaction not found.");
      if (txn.accountId !== rec.accountId) {
        throw new DomainError("VALIDATION", "Transaction belongs to a different account.");
      }
      if (txn.direction !== line.direction || fromMinor(toMinor(txn.amount)) !== fromMinor(toMinor(line.amount))) {
        throw new DomainError("VALIDATION", "Transaction direction and amount must match the statement line.");
      }
      await tx
        .update(accountTransactions)
        .set({ isReconciled: true, reconciledAt: new Date(), reconciliationId: rec.id })
        .where(eq(accountTransactions.id, txn.id));
    } else if (line.matchedTransactionId) {
      await tx
        .update(accountTransactions)
        .set({ isReconciled: false, reconciledAt: null, reconciliationId: null })
        .where(eq(accountTransactions.id, line.matchedTransactionId));
    }

    const [updated] = await tx
      .update(accountReconciliationLines)
      .set({
        matchedTransactionId: input.matchStatus === "matched" ? input.matchedTransactionId : null,
        matchStatus: input.matchStatus,
        notes: input.notes ?? line.notes,
      })
      .where(eq(accountReconciliationLines.id, line.id))
      .returning();

    await recalculateReconciliationTotals(tx, actor.companyId, rec.id);
    return updated;
  });
}

export async function completeAccountReconciliation(actor: Actor, reconciliationId: string, notes?: string) {
  requirePermission(actor, "finance.reconcile.manage");
  const input = parseFinanceInput(completeReconciliationSchema, { reconciliationId, notes }, "Complete reconciliation");

  return withTransaction(async (tx) => {
    const [rec] = await tx
      .select()
      .from(accountReconciliations)
      .where(and(eq(accountReconciliations.companyId, actor.companyId), eq(accountReconciliations.id, input.reconciliationId)))
      .for("update");
    if (!rec) throw new DomainError("NOT_FOUND", "Reconciliation session not found.");
    if (rec.status === "completed") return rec;

    await recalculateReconciliationTotals(tx, actor.companyId, rec.id);
    const [fresh] = await tx
      .select()
      .from(accountReconciliations)
      .where(eq(accountReconciliations.id, rec.id));

    if (toMinor(fresh!.unreconciledDifference) !== 0 && !input.notes && !fresh!.notes) {
      throw new DomainError("VALIDATION", "Provide a note explaining the unreconciled difference before closing.");
    }

    const now = new Date();
    const [completed] = await tx
      .update(accountReconciliations)
      .set({
        status: "completed",
        completedAt: now,
        completedBy: actor.userId,
        notes: input.notes ?? fresh!.notes,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(accountReconciliations.id, rec.id))
      .returning();

    await audit.record(tx, {
      actor,
      entity: "account_reconciliation",
      entityId: rec.id,
      action: "finance.reconciliation.completed",
      after: { status: "completed", difference: completed.unreconciledDifference },
    });

    return completed;
  });
}
