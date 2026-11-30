import "server-only";
import { and, desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, withTransaction } from "@/db";
import { accountTransfers, financialAccounts } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { nextCode } from "@/lib/codes";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { postAccountMovement, reverseAccountMovement } from "../transactions/service";
import { parseFinanceInput, requireAnyPermission, stableRequestHash } from "../validation";
import { createTransferSchema, reverseTransferSchema, type CreateTransferInput, type ReverseTransferInput } from "./schemas";

export type AccountTransferDTO = {
  id: string;
  transferCode: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountName: string;
  amount: string;
  transferDate: string;
  method: string;
  reference: string | null;
  notes: string | null;
  status: "completed" | "reversed";
  reversedAt: Date | null;
  reverseReason: string | null;
};

export async function listAccountTransfers(actor: Actor): Promise<AccountTransferDTO[]> {
  requireAnyPermission(actor, ["finance.accounts.read", "finance.transfers.record", "finance.transactions.read"]);
  const fromAcc = alias(financialAccounts, "from_acc");
  const toAcc = alias(financialAccounts, "to_acc");

  const rows = await db
    .select({
      id: accountTransfers.id,
      transferCode: accountTransfers.transferCode,
      fromAccountId: accountTransfers.fromAccountId,
      fromAccountName: fromAcc.name,
      toAccountId: accountTransfers.toAccountId,
      toAccountName: toAcc.name,
      amount: accountTransfers.amount,
      transferDate: accountTransfers.transferDate,
      method: accountTransfers.method,
      reference: accountTransfers.reference,
      notes: accountTransfers.notes,
      status: accountTransfers.status,
      reversedAt: accountTransfers.reversedAt,
      reverseReason: accountTransfers.reverseReason,
    })
    .from(accountTransfers)
    .innerJoin(fromAcc, eq(fromAcc.id, accountTransfers.fromAccountId))
    .innerJoin(toAcc, eq(toAcc.id, accountTransfers.toAccountId))
    .where(eq(accountTransfers.companyId, actor.companyId))
    .orderBy(desc(accountTransfers.transferDate), desc(accountTransfers.createdAt))
    .limit(100);

  return rows.map((r) => ({ ...r, amount: fromMinor(toMinor(r.amount)) }));
}

export async function recordAccountTransfer(actor: Actor, rawInput: CreateTransferInput): Promise<AccountTransferDTO> {
  requirePermission(actor, "finance.transfers.record");
  const input = parseFinanceInput(createTransferSchema, rawInput, "Account transfer");
  const normalizedAmount = fromMinor(toMinor(input.amount));

  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: input.idempotencyKey,
      operation: "finance.transfer.record",
      requestHash: stableRequestHash("finance.transfer.record", input),
    });
    if (claim.replay) return claim.response as AccountTransferDTO;

    const [fromAcc] = await tx
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.id, input.fromAccountId)));
    const [toAcc] = await tx
      .select()
      .from(financialAccounts)
      .where(and(eq(financialAccounts.companyId, actor.companyId), eq(financialAccounts.id, input.toAccountId)));

    if (!fromAcc || !toAcc) throw new DomainError("NOT_FOUND", "Transfer source or destination account not found.");
    if (!fromAcc.isActive || !toAcc.isActive) {
      throw new DomainError("CONFLICT", "Both source and destination accounts must be active.");
    }
    if (fromAcc.currency !== toAcc.currency) {
      throw new DomainError("VALIDATION", "Cross-currency transfers are not supported yet.");
    }

    const transferCode = await nextCode(tx, actor.companyId, "XFR");
    const [transfer] = await tx
      .insert(accountTransfers)
      .values({
        companyId: actor.companyId,
        transferCode,
        fromAccountId: fromAcc.id,
        toAccountId: toAcc.id,
        amount: normalizedAmount,
        transferDate: input.transferDate,
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        status: "completed",
        idempotencyKey: input.idempotencyKey,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: fromAcc.id,
      direction: "outflow",
      category: "transfer_out",
      amount: normalizedAmount,
      currency: fromAcc.currency,
      transactionDate: input.transferDate,
      method: input.method,
      reference: input.reference ?? transferCode,
      counterpartyName: toAcc.name,
      description: `Transfer ${transferCode} to ${toAcc.name}`,
      sourceType: "transfer",
      sourceId: transfer.id,
      actorUserId: actor.userId,
    });

    await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: toAcc.id,
      direction: "inflow",
      category: "transfer_in",
      amount: normalizedAmount,
      currency: toAcc.currency,
      transactionDate: input.transferDate,
      method: input.method,
      reference: input.reference ?? transferCode,
      counterpartyName: fromAcc.name,
      description: `Transfer ${transferCode} from ${fromAcc.name}`,
      sourceType: "transfer",
      sourceId: transfer.id,
      actorUserId: actor.userId,
    });

    const dto: AccountTransferDTO = {
      id: transfer.id,
      transferCode: transfer.transferCode,
      fromAccountId: fromAcc.id,
      fromAccountName: fromAcc.name,
      toAccountId: toAcc.id,
      toAccountName: toAcc.name,
      amount: normalizedAmount,
      transferDate: transfer.transferDate,
      method: transfer.method,
      reference: transfer.reference,
      notes: transfer.notes,
      status: transfer.status,
      reversedAt: transfer.reversedAt,
      reverseReason: transfer.reverseReason,
    };

    await audit.record(tx, {
      actor,
      entity: "account_transfer",
      entityId: transfer.id,
      action: "finance.transfer.recorded",
      after: { transferCode, fromAccountId: fromAcc.id, toAccountId: toAcc.id, amount: normalizedAmount },
    });

    await completeIdempotentOperation(tx, claim.id, "account_transfer", transfer.id, dto);
    return dto;
  });
}

export async function reverseAccountTransfer(actor: Actor, rawInput: ReverseTransferInput): Promise<AccountTransferDTO> {
  requirePermission(actor, "finance.transfers.reverse");
  const input = parseFinanceInput(reverseTransferSchema, rawInput, "Transfer reversal");

  return withTransaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(accountTransfers)
      .where(and(eq(accountTransfers.companyId, actor.companyId), eq(accountTransfers.id, input.transferId)))
      .for("update");
    if (!existing) throw new DomainError("NOT_FOUND", "Transfer not found.");
    if (existing.status === "reversed") {
      throw new DomainError("CONFLICT", "Transfer has already been reversed.");
    }

    const now = new Date();
    const [updated] = await tx
      .update(accountTransfers)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: actor.userId,
        reverseReason: input.reason,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(accountTransfers.id, existing.id))
      .returning();

    await reverseAccountMovement(tx, {
      companyId: actor.companyId,
      sourceType: "transfer",
      sourceId: existing.id,
      reversedByUserId: actor.userId,
      reason: input.reason,
    });

    const [fromAcc] = await tx.select({ name: financialAccounts.name }).from(financialAccounts).where(eq(financialAccounts.id, updated.fromAccountId));
    const [toAcc] = await tx.select({ name: financialAccounts.name }).from(financialAccounts).where(eq(financialAccounts.id, updated.toAccountId));

    await audit.record(tx, {
      actor,
      entity: "account_transfer",
      entityId: existing.id,
      action: "finance.transfer.reversed",
      before: { status: existing.status },
      after: { status: updated.status, reverseReason: input.reason },
    });

    return {
      id: updated.id,
      transferCode: updated.transferCode,
      fromAccountId: updated.fromAccountId,
      fromAccountName: fromAcc?.name ?? "",
      toAccountId: updated.toAccountId,
      toAccountName: toAcc?.name ?? "",
      amount: fromMinor(toMinor(updated.amount)),
      transferDate: updated.transferDate,
      method: updated.method,
      reference: updated.reference,
      notes: updated.notes,
      status: updated.status,
      reversedAt: updated.reversedAt,
      reverseReason: updated.reverseReason,
    };
  });
}
