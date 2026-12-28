"use server";

import { revalidatePath } from "next/cache";
import { getActor } from "@/lib/auth/actor";
import {
  approveEmployeePaymentRecord,
  createEmployeePaymentRecord,
  disburseEmployeePayment,
  financeActionFailure,
  reverseEmployeeDisbursement,
  type FinanceActionResult,
} from "@/modules/finance";

function text(fd: FormData, name: string): string {
  const v = fd.get(name);
  return typeof v === "string" ? v : "";
}

export async function createEmployeePaymentAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const advId = text(formData, "advancePaymentId");
    const recAmt = text(formData, "advanceRecoveryAmount") || "0";
    const created = await createEmployeePaymentRecord(actor, {
      employeeId: text(formData, "employeeId"),
      paymentType: text(formData, "paymentType") as never,
      payPeriodStart: text(formData, "payPeriodStart") || null,
      payPeriodEnd: text(formData, "payPeriodEnd") || null,
      grossAmount: text(formData, "grossAmount"),
      deductionAmount: text(formData, "deductionAmount") || "0",
      advanceRecoveryAmount: recAmt,
      recoveries: advId && Number(recAmt) > 0 ? [{ advancePaymentId: advId, amount: recAmt }] : undefined,
      notes: text(formData, "notes") || undefined,
      autoApprove: formData.get("autoApprove") === "on",
    });
    revalidatePath("/finance");
    revalidatePath("/finance/employee-payments");
    revalidatePath(`/employees/${text(formData, "employeeId")}`);
    return { ok: true, data: { id: created.id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function approveEmployeePaymentAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "employeePaymentId");
    await approveEmployeePaymentRecord(actor, {
      employeePaymentId: id,
      decision: text(formData, "decision") as "approved" | "rejected",
      notes: text(formData, "notes") || undefined,
    });
    revalidatePath("/finance");
    revalidatePath("/finance/employee-payments");
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function disburseEmployeePaymentAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const res = await disburseEmployeePayment(actor, {
      employeePaymentId: text(formData, "employeePaymentId"),
      accountId: text(formData, "accountId") || undefined,
      amount: text(formData, "amount"),
      paymentDate: text(formData, "paymentDate"),
      method: (text(formData, "method") || "bank_transfer") as never,
      reference: text(formData, "reference") || undefined,
      notes: text(formData, "notes") || undefined,
      idempotencyKey: text(formData, "idempotencyKey") || crypto.randomUUID(),
    });
    revalidatePath("/finance");
    revalidatePath("/finance/employee-payments");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id: res.disbursementId } };
  } catch (error) {
    return financeActionFailure(error);
  }
}

export async function reverseEmployeeDisbursementAction(
  _prev: FinanceActionResult<{ id: string }> | null,
  formData: FormData,
): Promise<FinanceActionResult<{ id: string }>> {
  try {
    const actor = await getActor();
    const id = text(formData, "disbursementId");
    await reverseEmployeeDisbursement(actor, { disbursementId: id, reason: text(formData, "reason") });
    revalidatePath("/finance/employee-payments");
    revalidatePath("/finance/transactions");
    return { ok: true, data: { id } };
  } catch (error) {
    return financeActionFailure(error);
  }
}
