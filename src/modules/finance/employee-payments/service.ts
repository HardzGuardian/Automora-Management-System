import "server-only";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, withTransaction } from "@/db";
import {
  companies,
  employeePaymentDisbursements,
  employeePaymentRecords,
  employees,
  financialAccounts,
  financialApprovals,
  salaryAdvanceRecoveries,
} from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { nextCode } from "@/lib/codes";
import { todayInTz } from "@/lib/dates";
import { DomainError } from "@/lib/errors";
import { beginIdempotentOperation, completeIdempotentOperation } from "@/lib/idempotency/with-idempotency";
import { fromMinor, toMinor } from "@/lib/money";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import { assertNotSelfConfirmed } from "../second-person";
import {
  postAccountMovement,
  resolveAccountForMovement,
  reverseAccountMovement,
} from "../transactions/service";
import { addMoneyStr, parseFinanceInput, stableRequestHash, subMoneyStr } from "../validation";
import {
  approveEmployeePaymentSchema,
  createEmployeePaymentSchema,
  disburseEmployeePaymentSchema,
  reverseEmployeeDisbursementSchema,
  type ApproveEmployeePaymentInput,
  type CreateEmployeePaymentInput,
  type DisburseEmployeePaymentInput,
  type ReverseEmployeeDisbursementInput,
} from "./schemas";

export type EmployeePaymentRecordDTO = {
  id: string;
  paymentCode: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  paymentType:
    | "monthly_salary"
    | "internship_stipend"
    | "salary_advance"
    | "bonus"
    | "incentive"
    | "reimbursement"
    | "allowance"
    | "freelance_fee"
    | "other";
  payPeriodStart: string | null;
  payPeriodEnd: string | null;
  currency: string;
  grossAmount: string;
  deductionAmount: string;
  advanceRecoveryAmount: string;
  netAmount: string;
  paidAmount: string;
  remainingAmount: string;
  status: "pending_approval" | "approved" | "partially_paid" | "paid" | "cancelled" | "reversed";
  approvalStatus: "not_required" | "pending" | "approved" | "rejected";
  rejectionReason: string | null;
  notes: string | null;
  disbursements?: Array<{ id: string; amount: string; paymentDate: string; status: string }>;
};

export async function listEmployeePaymentRecords(
  actor: Actor,
  opts: { employeeId?: string; status?: string; paymentType?: string } = {},
): Promise<EmployeePaymentRecordDTO[]> {
  requirePermission(actor, "finance.employee_payments.read");
  const filters = [eq(employeePaymentRecords.companyId, actor.companyId)];
  if (opts.employeeId) filters.push(eq(employeePaymentRecords.employeeId, opts.employeeId));
  if (opts.status) {
    filters.push(eq(employeePaymentRecords.status, opts.status as EmployeePaymentRecordDTO["status"]));
  }
  if (opts.paymentType) {
    filters.push(eq(employeePaymentRecords.paymentType, opts.paymentType as EmployeePaymentRecordDTO["paymentType"]));
  }

  const rows = await db
    .select({
      id: employeePaymentRecords.id,
      paymentCode: employeePaymentRecords.paymentCode,
      employeeId: employeePaymentRecords.employeeId,
      employeeName: employees.fullName,
      employeeCode: employees.employeeCode,
      paymentType: employeePaymentRecords.paymentType,
      payPeriodStart: employeePaymentRecords.payPeriodStart,
      payPeriodEnd: employeePaymentRecords.payPeriodEnd,
      currency: employeePaymentRecords.currency,
      grossAmount: employeePaymentRecords.grossAmount,
      deductionAmount: employeePaymentRecords.deductionAmount,
      advanceRecoveryAmount: employeePaymentRecords.advanceRecoveryAmount,
      netAmount: employeePaymentRecords.netAmount,
      paidAmount: employeePaymentRecords.paidAmount,
      status: employeePaymentRecords.status,
      approvalStatus: employeePaymentRecords.approvalStatus,
      rejectionReason: employeePaymentRecords.rejectionReason,
      notes: employeePaymentRecords.notes,
    })
    .from(employeePaymentRecords)
    .innerJoin(employees, eq(employees.id, employeePaymentRecords.employeeId))
    .where(and(...filters))
    .orderBy(desc(employeePaymentRecords.createdAt));

  const recordIds = rows.map((r) => r.id);
  const disbMap = new Map<string, Array<{ id: string; amount: string; paymentDate: string; status: string }>>();
  if (recordIds.length > 0) {
    const disbRows = await db
      .select({
        id: employeePaymentDisbursements.id,
        employeePaymentId: employeePaymentDisbursements.employeePaymentId,
        amount: employeePaymentDisbursements.amount,
        paymentDate: employeePaymentDisbursements.paymentDate,
        status: employeePaymentDisbursements.status,
      })
      .from(employeePaymentDisbursements)
      .where(
        and(
          eq(employeePaymentDisbursements.companyId, actor.companyId),
          inArray(employeePaymentDisbursements.employeePaymentId, recordIds),
          ne(employeePaymentDisbursements.status, "reversed"),
        ),
      )
      .orderBy(desc(employeePaymentDisbursements.paymentDate));
    for (const d of disbRows) {
      const list = disbMap.get(d.employeePaymentId) ?? [];
      list.push({ id: d.id, amount: fromMinor(toMinor(d.amount)), paymentDate: d.paymentDate, status: d.status });
      disbMap.set(d.employeePaymentId, list);
    }
  }

  return rows.map((r) => {
    const netAmount = fromMinor(toMinor(r.netAmount));
    const paidAmount = fromMinor(toMinor(r.paidAmount));
    return {
      ...r,
      grossAmount: fromMinor(toMinor(r.grossAmount)),
      deductionAmount: fromMinor(toMinor(r.deductionAmount)),
      advanceRecoveryAmount: fromMinor(toMinor(r.advanceRecoveryAmount)),
      netAmount,
      paidAmount,
      remainingAmount: subMoneyStr(netAmount, paidAmount),
      disbursements: disbMap.get(r.id) ?? [],
    };
  });
}

export async function getEmployeePaymentDetail(actor: Actor, id: string) {
  requirePermission(actor, "finance.employee_payments.read");
  const [record] = await listEmployeePaymentRecords(actor).then((rows) => rows.filter((r) => r.id === id));
  if (!record) throw new DomainError("NOT_FOUND", "Employee payment record not found.");

  const disbursements = await db
    .select({
      id: employeePaymentDisbursements.id,
      accountId: employeePaymentDisbursements.accountId,
      accountName: financialAccounts.name,
      amount: employeePaymentDisbursements.amount,
      paymentDate: employeePaymentDisbursements.paymentDate,
      method: employeePaymentDisbursements.method,
      reference: employeePaymentDisbursements.reference,
      notes: employeePaymentDisbursements.notes,
      status: employeePaymentDisbursements.status,
      reverseReason: employeePaymentDisbursements.reverseReason,
    })
    .from(employeePaymentDisbursements)
    .innerJoin(financialAccounts, eq(financialAccounts.id, employeePaymentDisbursements.accountId))
    .where(
      and(
        eq(employeePaymentDisbursements.companyId, actor.companyId),
        eq(employeePaymentDisbursements.employeePaymentId, id),
      ),
    )
    .orderBy(desc(employeePaymentDisbursements.paymentDate));

  return {
    record,
    disbursements: disbursements.map((d) => ({ ...d, amount: fromMinor(toMinor(d.amount)) })),
  };
}

export async function listOpenSalaryAdvances(actor: Actor, employeeId?: string) {
  requirePermission(actor, "finance.employee_payments.read");
  const filters = [
    eq(employeePaymentRecords.companyId, actor.companyId),
    eq(employeePaymentRecords.paymentType, "salary_advance"),
  ];
  if (employeeId) filters.push(eq(employeePaymentRecords.employeeId, employeeId));

  const advances = await db
    .select({
      id: employeePaymentRecords.id,
      paymentCode: employeePaymentRecords.paymentCode,
      employeeId: employeePaymentRecords.employeeId,
      employeeName: employees.fullName,
      paidAmount: employeePaymentRecords.paidAmount,
      netAmount: employeePaymentRecords.netAmount,
      createdAt: employeePaymentRecords.createdAt,
    })
    .from(employeePaymentRecords)
    .innerJoin(employees, eq(employees.id, employeePaymentRecords.employeeId))
    .where(and(...filters));

  const advIds = advances.map((a) => a.id);
  const recMap = new Map<string, string>();
  if (advIds.length > 0) {
    const recoveredRows = await db
      .select({
        advancePaymentId: salaryAdvanceRecoveries.advancePaymentId,
        totalRecovered: sql<string>`COALESCE(SUM(${salaryAdvanceRecoveries.amount}::numeric), 0)::numeric`,
      })
      .from(salaryAdvanceRecoveries)
      .where(
        and(
          eq(salaryAdvanceRecoveries.companyId, actor.companyId),
          inArray(salaryAdvanceRecoveries.advancePaymentId, advIds),
        ),
      )
      .groupBy(salaryAdvanceRecoveries.advancePaymentId);
    for (const r of recoveredRows) recMap.set(r.advancePaymentId, r.totalRecovered);
  }

  return advances
    .map((a) => {
      const paid = fromMinor(toMinor(a.paidAmount));
      const recovered = fromMinor(toMinor(recMap.get(a.id) ?? "0"));
      const remaining = subMoneyStr(paid, recovered);
      return { ...a, paidAmount: paid, recoveredAmount: recovered, remainingBalance: remaining };
    })
    .filter((a) => toMinor(a.remainingBalance) > 0);
}

export async function createEmployeePaymentRecord(
  actor: Actor,
  rawInput: CreateEmployeePaymentInput,
): Promise<EmployeePaymentRecordDTO> {
  requirePermission(actor, "finance.employee_payments.manage");
  const input = parseFinanceInput(createEmployeePaymentSchema, rawInput, "Employee payment");

  if (input.autoApprove) {
    requirePermission(actor, "finance.employee_payments.approve");
    await assertNotSelfConfirmed(actor, actor.userId);
  }

  const grossMinor = toMinor(input.grossAmount);
  const dedMinor = toMinor(input.deductionAmount);
  const recMinor = toMinor(input.advanceRecoveryAmount);
  const netMinor = grossMinor - dedMinor - recMinor;
  if (netMinor < 0) {
    throw new DomainError("VALIDATION", "Deductions and advance recovery cannot exceed gross amount.");
  }

  if (input.recoveries && input.recoveries.length > 0) {
    const recoverySumMinor = input.recoveries.reduce((s, r) => s + toMinor(r.amount), 0);
    if (recoverySumMinor !== recMinor) {
      throw new DomainError("VALIDATION", "Sum of advance recovery links must match advanceRecoveryAmount.");
    }
  } else if (recMinor > 0) {
    throw new DomainError("VALIDATION", "Specify which salary advance record(s) are being recovered.");
  }

  return withTransaction(async (tx) => {
    const [company] = await tx
      .select({ currency: companies.currency })
      .from(companies)
      .where(eq(companies.id, actor.companyId));
    const [emp] = await tx
      .select()
      .from(employees)
      .where(and(eq(employees.companyId, actor.companyId), eq(employees.id, input.employeeId), isNull(employees.archivedAt)));
    if (!emp) throw new DomainError("NOT_FOUND", "Employee not found.");
    if (input.paymentType === "internship_stipend" && emp.employmentType !== "Internship") {
      throw new DomainError("VALIDATION", "Stipends can only be recorded for internships.");
    }

    // Lock and validate referenced salary advances before creating recovery links
    if (input.recoveries && input.recoveries.length > 0) {
      const advIds = [...new Set(input.recoveries.map((r) => r.advancePaymentId))].sort();
      const advRows = await tx
        .select()
        .from(employeePaymentRecords)
        .where(
          and(
            eq(employeePaymentRecords.companyId, actor.companyId),
            eq(employeePaymentRecords.employeeId, emp.id),
            eq(employeePaymentRecords.paymentType, "salary_advance"),
            inArray(employeePaymentRecords.id, advIds),
          ),
        )
        .for("update");
      if (advRows.length !== advIds.length) {
        throw new DomainError("NOT_FOUND", "One or more salary advances were not found for this employee.");
      }

      const prevRecoveries = await tx
        .select({
          advancePaymentId: salaryAdvanceRecoveries.advancePaymentId,
          totalRecovered: sql<string>`COALESCE(SUM(${salaryAdvanceRecoveries.amount}::numeric), 0)::numeric`,
        })
        .from(salaryAdvanceRecoveries)
        .where(
          and(
            eq(salaryAdvanceRecoveries.companyId, actor.companyId),
            inArray(salaryAdvanceRecoveries.advancePaymentId, advIds),
          ),
        )
        .groupBy(salaryAdvanceRecoveries.advancePaymentId);
      const prevMap = new Map(prevRecoveries.map((p) => [p.advancePaymentId, toMinor(p.totalRecovered)]));
      const advMap = new Map(advRows.map((a) => [a.id, toMinor(a.paidAmount)]));

      for (const req of input.recoveries) {
        const paidMinor = advMap.get(req.advancePaymentId) ?? 0;
        const usedMinor = prevMap.get(req.advancePaymentId) ?? 0;
        const reqAmtMinor = toMinor(req.amount);
        if (usedMinor + reqAmtMinor > paidMinor) {
          throw new DomainError("CONFLICT", "Recovery amount exceeds the remaining paid balance of the salary advance.");
        }
        prevMap.set(req.advancePaymentId, usedMinor + reqAmtMinor);
      }
    }

    const paymentCode = await nextCode(tx, actor.companyId, "EPR");
    const approvedNow = input.autoApprove ? new Date() : null;

    const [created] = await tx
      .insert(employeePaymentRecords)
      .values({
        companyId: actor.companyId,
        employeeId: emp.id,
        paymentCode,
        paymentType: input.paymentType,
        payPeriodStart: input.payPeriodStart ?? null,
        payPeriodEnd: input.payPeriodEnd ?? null,
        currency: company?.currency ?? "INR",
        grossAmount: fromMinor(grossMinor),
        deductionAmount: fromMinor(dedMinor),
        advanceRecoveryAmount: fromMinor(recMinor),
        netAmount: fromMinor(netMinor),
        paidAmount: "0.00",
        status: input.autoApprove ? "approved" : "pending_approval",
        approvalStatus: input.autoApprove ? "approved" : "pending",
        approvedBy: approvedNow ? actor.userId : null,
        approvedAt: approvedNow,
        notes: input.notes ?? null,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    if (input.recoveries && input.recoveries.length > 0) {
      await tx.insert(salaryAdvanceRecoveries).values(
        input.recoveries.map((r) => ({
          companyId: actor.companyId,
          advancePaymentId: r.advancePaymentId,
          recoveryPaymentId: created.id,
          amount: fromMinor(toMinor(r.amount)),
          createdBy: actor.userId,
        })),
      );
    }

    await audit.record(tx, {
      actor,
      entity: "employee_payment",
      entityId: created.id,
      action: "finance.employee_payment.created",
      after: { paymentCode, employeeId: emp.id, paymentType: created.paymentType, netAmount: created.netAmount },
    });

    return {
      id: created.id,
      paymentCode: created.paymentCode,
      employeeId: emp.id,
      employeeName: emp.fullName,
      employeeCode: emp.employeeCode,
      paymentType: created.paymentType,
      payPeriodStart: created.payPeriodStart,
      payPeriodEnd: created.payPeriodEnd,
      currency: created.currency,
      grossAmount: fromMinor(grossMinor),
      deductionAmount: fromMinor(dedMinor),
      advanceRecoveryAmount: fromMinor(recMinor),
      netAmount: fromMinor(netMinor),
      paidAmount: "0.00",
      remainingAmount: fromMinor(netMinor),
      status: created.status,
      approvalStatus: created.approvalStatus,
      rejectionReason: null,
      notes: created.notes,
    };
  });
}

export async function approveEmployeePaymentRecord(actor: Actor, rawInput: ApproveEmployeePaymentInput) {
  requirePermission(actor, "finance.employee_payments.approve");
  const input = parseFinanceInput(approveEmployeePaymentSchema, rawInput, "Employee payment approval");

  return withTransaction(async (tx) => {
    const [rec] = await tx
      .select()
      .from(employeePaymentRecords)
      .where(and(eq(employeePaymentRecords.companyId, actor.companyId), eq(employeePaymentRecords.id, input.employeePaymentId)))
      .for("update");
    if (!rec) throw new DomainError("NOT_FOUND", "Employee payment record not found.");
    if (rec.approvalStatus !== "pending") {
      throw new DomainError("CONFLICT", "Only pending employee payments can be reviewed.");
    }
    if (input.decision === "approved") {
      await assertNotSelfConfirmed(actor, rec.createdBy);
    }

    const now = new Date();
    const [updated] = await tx
      .update(employeePaymentRecords)
      .set({
        approvalStatus: input.decision,
        status: input.decision === "approved" ? "approved" : "cancelled",
        approvedBy: input.decision === "approved" ? actor.userId : null,
        approvedAt: input.decision === "approved" ? now : null,
        rejectionReason: input.decision === "rejected" ? input.notes ?? null : null,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(employeePaymentRecords.id, rec.id))
      .returning();

    await tx.insert(financialApprovals).values({
      companyId: actor.companyId,
      entityType: "employee_payment",
      entityId: rec.id,
      action: input.decision,
      actorUserId: actor.userId,
      comments: input.notes ?? null,
    });

    await audit.record(tx, {
      actor,
      entity: "employee_payment",
      entityId: rec.id,
      action: `finance.employee_payment.${input.decision}`,
      before: { status: rec.status, approvalStatus: rec.approvalStatus },
      after: { status: updated.status, approvalStatus: updated.approvalStatus },
    });

    return updated;
  });
}

export async function disburseEmployeePayment(actor: Actor, rawInput: DisburseEmployeePaymentInput) {
  requirePermission(actor, "finance.employee_payments.pay");
  const input = parseFinanceInput(disburseEmployeePaymentSchema, rawInput, "Disburse employee payment");
  if (input.paymentDate > todayInTz(actor.timezone)) {
    throw new DomainError("VALIDATION", "Payment date cannot be in the future.");
  }
  const amount = fromMinor(toMinor(input.amount));

  return withTransaction(async (tx) => {
    const claim = await beginIdempotentOperation(tx, {
      companyId: actor.companyId,
      key: input.idempotencyKey,
      operation: "finance.employee_payment.disburse",
      requestHash: stableRequestHash("finance.employee_payment.disburse", input),
    });
    if (claim.replay) return claim.response as { disbursementId: string; status: string; paidAmount: string };

    const [rec] = await tx
      .select()
      .from(employeePaymentRecords)
      .where(and(eq(employeePaymentRecords.companyId, actor.companyId), eq(employeePaymentRecords.id, input.employeePaymentId)))
      .for("update");
    if (!rec) throw new DomainError("NOT_FOUND", "Employee payment record not found.");
    if (rec.approvalStatus !== "approved" || rec.status === "cancelled" || rec.status === "reversed") {
      throw new DomainError("CONFLICT", "Employee payment must be approved and active before disbursement.");
    }

    const remainingMinor = toMinor(rec.netAmount) - toMinor(rec.paidAmount);
    if (toMinor(amount) > remainingMinor) {
      throw new DomainError("CONFLICT", "Disbursement exceeds remaining net payable amount.");
    }

    const account = await resolveAccountForMovement(tx, actor.companyId, input.accountId, actor.userId);
    const [emp] = await tx.select({ fullName: employees.fullName }).from(employees).where(eq(employees.id, rec.employeeId));
    const now = new Date();

    const [disb] = await tx
      .insert(employeePaymentDisbursements)
      .values({
        companyId: actor.companyId,
        employeePaymentId: rec.id,
        accountId: account.id,
        amount,
        paymentDate: input.paymentDate,
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        status: "confirmed",
        confirmedAt: now,
        confirmedBy: actor.userId,
        idempotencyKey: input.idempotencyKey,
        createdBy: actor.userId,
        updatedBy: actor.userId,
      })
      .returning();

    const txn = await postAccountMovement(tx, {
      companyId: actor.companyId,
      accountId: account.id,
      direction: "outflow",
      category: "employee_payment",
      amount,
      currency: rec.currency,
      transactionDate: input.paymentDate,
      method: input.method,
      reference: input.reference ?? null,
      counterpartyName: emp?.fullName ?? "Employee",
      description: `${rec.paymentCode} — ${rec.paymentType.replace(/_/g, " ")} (${emp?.fullName ?? "Employee"})`,
      sourceType: "employee_payment_disbursement",
      sourceId: disb.id,
      employeeId: rec.employeeId,
      actorUserId: actor.userId,
    });

    await tx
      .update(employeePaymentDisbursements)
      .set({ accountTransactionId: txn.id })
      .where(eq(employeePaymentDisbursements.id, disb.id));

    const newPaid = addMoneyStr(rec.paidAmount, amount);
    const newStatus = toMinor(newPaid) >= toMinor(rec.netAmount) ? "paid" : "partially_paid";

    await tx
      .update(employeePaymentRecords)
      .set({
        paidAmount: newPaid,
        status: newStatus,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(employeePaymentRecords.id, rec.id));

    const response = {
      disbursementId: disb.id,
      status: newStatus,
      paidAmount: newPaid,
      accountTransactionId: txn.id,
    };

    await audit.record(tx, {
      actor,
      entity: "employee_payment",
      entityId: rec.id,
      action: "finance.employee_payment.disbursed",
      before: { status: rec.status, paidAmount: rec.paidAmount },
      after: { status: newStatus, paidAmount: newPaid, disbursementId: disb.id },
    });

    await completeIdempotentOperation(tx, claim.id, "employee_payment_disbursement", disb.id, response);
    return response;
  });
}

export async function reverseEmployeeDisbursement(actor: Actor, rawInput: ReverseEmployeeDisbursementInput) {
  requirePermission(actor, "finance.employee_payments.pay");
  const input = parseFinanceInput(reverseEmployeeDisbursementSchema, rawInput, "Reverse employee disbursement");

  return withTransaction(async (tx) => {
    const [disb] = await tx
      .select()
      .from(employeePaymentDisbursements)
      .where(
        and(
          eq(employeePaymentDisbursements.companyId, actor.companyId),
          eq(employeePaymentDisbursements.id, input.disbursementId),
        ),
      )
      .for("update");
    if (!disb) throw new DomainError("NOT_FOUND", "Employee disbursement not found.");
    if (disb.status === "reversed") throw new DomainError("CONFLICT", "Disbursement has already been reversed.");

    const [rec] = await tx
      .select()
      .from(employeePaymentRecords)
      .where(eq(employeePaymentRecords.id, disb.employeePaymentId))
      .for("update");
    if (!rec) throw new DomainError("NOT_FOUND", "Employee payment record not found.");

    const now = new Date();
    await tx
      .update(employeePaymentDisbursements)
      .set({
        status: "reversed",
        reversedAt: now,
        reversedBy: actor.userId,
        reverseReason: input.reason,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(employeePaymentDisbursements.id, disb.id));

    await reverseAccountMovement(tx, {
      companyId: actor.companyId,
      sourceType: "employee_payment_disbursement",
      sourceId: disb.id,
      direction: "outflow",
      reversedByUserId: actor.userId,
      reason: input.reason,
    });

    const newPaidMinor = Math.max(0, toMinor(rec.paidAmount) - toMinor(disb.amount));
    const newPaid = fromMinor(newPaidMinor);
    const newStatus = newPaidMinor === 0 ? "approved" : "partially_paid";

    await tx
      .update(employeePaymentRecords)
      .set({
        paidAmount: newPaid,
        status: newStatus,
        updatedAt: now,
        updatedBy: actor.userId,
      })
      .where(eq(employeePaymentRecords.id, rec.id));

    await audit.record(tx, {
      actor,
      entity: "employee_payment",
      entityId: rec.id,
      action: "finance.employee_disbursement.reversed",
      before: { status: rec.status, paidAmount: rec.paidAmount },
      after: { status: newStatus, paidAmount: newPaid, reason: input.reason },
    });

    return { disbursementId: disb.id, status: newStatus, paidAmount: newPaid };
  });
}

export async function getEmployeeCompensationSummary(actor: Actor, employeeId?: string) {
  const records = await listEmployeePaymentRecords(actor, { employeeId });
  const openAdvances = await listOpenSalaryAdvances(actor, employeeId);
  const byType = new Map<string, { paymentType: string; totalNet: string; totalPaid: string; count: number }>();

  let totalNet = "0.00";
  let totalPaid = "0.00";
  let totalPending = "0.00";

  for (const r of records) {
    if (r.status === "cancelled" || r.status === "reversed") continue;
    totalNet = addMoneyStr(totalNet, r.netAmount);
    totalPaid = addMoneyStr(totalPaid, r.paidAmount);
    totalPending = addMoneyStr(totalPending, r.remainingAmount);
    const cur = byType.get(r.paymentType) ?? { paymentType: r.paymentType, totalNet: "0.00", totalPaid: "0.00", count: 0 };
    cur.totalNet = addMoneyStr(cur.totalNet, r.netAmount);
    cur.totalPaid = addMoneyStr(cur.totalPaid, r.paidAmount);
    cur.count += 1;
    byType.set(r.paymentType, cur);
  }

  const totalOpenAdvance = openAdvances.reduce((s, a) => addMoneyStr(s, a.remainingBalance), "0.00");
  return {
    totalNet,
    totalPaid,
    totalPending,
    totalOpenAdvance,
    byType: [...byType.values()],
  };
}
