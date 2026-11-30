"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/lib/auth/actor";
import {
  financeActionFailure,
  reimbursePartnerClaim,
  reverseReimbursement,
  reviewPartnerClaim,
  submitPartnerClaim,
  type FinanceActionResult,
} from "@/modules/finance";

function text(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

export async function submitPartnerClaimAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const created = await submitPartnerClaim(actor, {
      partnerEmployeeId: text(formData, "partnerEmployeeId") || undefined,
      categoryId: text(formData, "categoryId"),
      projectId: text(formData, "projectId") || null,
      payeeName: text(formData, "payeeName"),
      description: text(formData, "description"),
      expenseDate: text(formData, "expenseDate"),
      amount: text(formData, "amount"),
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/partner-claims");
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reviewPartnerClaimAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const claimId = text(formData, "claimId");
    const decision = text(formData, "decision") as "approved" | "rejected" | "queried";
    await reviewPartnerClaim(actor, {
      claimId,
      decision,
      notes: text(formData, "notes") || undefined,
    });
    revalidatePath("/finance");
    revalidatePath("/finance/partner-claims");
    return { ok: true, data: { id: claimId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reimbursePartnerClaimAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const res = await reimbursePartnerClaim(actor, {
      claimId: text(formData, "claimId"),
      accountId: text(formData, "accountId") || undefined,
      amount: text(formData, "amount"),
      reimbursementDate: text(formData, "reimbursementDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      notes: text(formData, "notes") || undefined,
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/partner-claims");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: res.reimbursementId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reverseReimbursementAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "reimbursementId");
    await reverseReimbursement(actor, { reimbursementId: id, reason: text(formData, "reason") });
    revalidatePath("/finance");
    revalidatePath("/finance/partner-claims");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}
