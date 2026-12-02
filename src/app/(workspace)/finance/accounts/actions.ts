"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/lib/auth/actor";
import {
  completeAccountReconciliation,
  createFinancialAccount,
  financeActionFailure,
  importStatementCsvLines,
  matchReconciliationLine,
  recordAccountTransfer,
  reverseAccountTransfer,
  startAccountReconciliation,
  updateFinancialAccount,
  type FinanceActionResult,
} from "@/modules/finance";

function text(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

export async function createAccountAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const created = await createFinancialAccount(actor, {
      name: text(formData, "name"),
      code: text(formData, "code") || undefined,
      type: (text(formData, "type") || "bank") as never,
      openingBalance: text(formData, "openingBalance") || "0",
      openingBalanceDate: text(formData, "openingBalanceDate") || undefined,
      institutionName: text(formData, "institutionName") || undefined,
      accountNumberLast4: text(formData, "accountNumberLast4") || undefined,
      upiId: text(formData, "upiId") || undefined,
      isDefault: formData.get("isDefault") === "on",
    });
    revalidatePath("/finance");
    revalidatePath("/finance/accounts");
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function toggleAccountActiveAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "accountId");
    const isActive = text(formData, "nextActive") === "true";
    await updateFinancialAccount(actor, id, { isActive });
    revalidatePath("/finance/accounts");
    revalidatePath(`/finance/accounts/${id}`);
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function updateAccountMetadataAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "accountId");
    await updateFinancialAccount(actor, id, {
      name: text(formData, "name") || undefined,
      code: text(formData, "code") || undefined,
      type: (text(formData, "type") || undefined) as never,
      institutionName: text(formData, "institutionName") || undefined,
      accountNumberLast4: text(formData, "accountNumberLast4") || undefined,
      upiId: text(formData, "upiId") || undefined,
      isDefault: formData.get("isDefault") === "on",
    });
    revalidatePath("/finance");
    revalidatePath("/finance/accounts");
    revalidatePath(`/finance/accounts/${id}`);
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function createTransferAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const created = await recordAccountTransfer(actor, {
      fromAccountId: text(formData, "fromAccountId"),
      toAccountId: text(formData, "toAccountId"),
      amount: text(formData, "amount"),
      transferDate: text(formData, "transferDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      notes: text(formData, "notes") || undefined,
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/accounts");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reverseTransferAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "transferId");
    await reverseAccountTransfer(actor, { transferId: id, reason: text(formData, "reason") });
    revalidatePath("/finance");
    revalidatePath("/finance/accounts");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function startReconciliationAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const rec = await startAccountReconciliation(actor, {
      accountId: text(formData, "accountId"),
      statementStartDate: text(formData, "statementStartDate"),
      statementEndDate: text(formData, "statementEndDate"),
      statementOpeningBalance: text(formData, "statementOpeningBalance"),
      statementClosingBalance: text(formData, "statementClosingBalance"),
      notes: text(formData, "notes") || undefined,
    });
    revalidatePath(`/finance/accounts/${text(formData, "accountId")}`);
    return { ok: true, data: { id: rec.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function importReconciliationCsvAction(
  _prev: FinanceActionResult<{ imported: number }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ imported: number }>> {
  try {
    const actor = await getActor();
    const reconciliationId = text(formData, "reconciliationId");
    const accountId = text(formData, "accountId");
    let csvContent = text(formData, "csvText");
    const file = formData.get("csvFile");
    if (!csvContent && file instanceof File && file.size > 0) {
      csvContent = await file.text();
    }
    const res = await importStatementCsvLines(actor, reconciliationId, csvContent, {
      dateColumn: text(formData, "dateColumn") || "Date",
      descriptionColumn: text(formData, "descriptionColumn") || "Description",
      referenceColumn: text(formData, "referenceColumn") || undefined,
      amountMode: (text(formData, "amountMode") || "signed") as "signed" | "split_debit_credit",
      amountColumn: text(formData, "amountColumn") || "Amount",
      debitColumn: text(formData, "debitColumn") || "Debit",
      creditColumn: text(formData, "creditColumn") || "Credit",
    });
    revalidatePath(`/finance/accounts/${accountId}`);
    return { ok: true, data: { imported: res.imported } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function matchReconciliationLineAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const reconciliationId = text(formData, "reconciliationId");
    const lineId = text(formData, "lineId");
    const accountId = text(formData, "accountId");
    const matchedTransactionId = text(formData, "matchedTransactionId") || null;
    const matchStatus = (text(formData, "matchStatus") || (matchedTransactionId ? "matched" : "unmatched")) as
      | "matched"
      | "unmatched"
      | "excluded";
    await matchReconciliationLine(actor, {
      reconciliationId,
      lineId,
      matchedTransactionId,
      matchStatus,
    });
    revalidatePath(`/finance/accounts/${accountId}`);
    return { ok: true, data: { id: lineId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function completeReconciliationAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const reconciliationId = text(formData, "reconciliationId");
    const accountId = text(formData, "accountId");
    await completeAccountReconciliation(actor, reconciliationId, text(formData, "notes") || undefined);
    revalidatePath(`/finance/accounts/${accountId}`);
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: reconciliationId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}
