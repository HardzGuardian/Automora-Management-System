import { z } from "zod";
import {
  businessDateSchema,
  nonNegativeAmountSchema,
  paymentMethodSchema,
  positiveAmountSchema,
} from "../validation";

export const employeePaymentTypeSchema = z.enum([
  "monthly_salary",
  "internship_stipend",
  "salary_advance",
  "bonus",
  "incentive",
  "reimbursement",
  "allowance",
  "freelance_fee",
  "other",
]);

export const advanceRecoveryItemSchema = z.object({
  advancePaymentId: z.string().uuid(),
  amount: positiveAmountSchema,
});

export const createEmployeePaymentSchema = z
  .object({
    employeeId: z.string().uuid(),
    paymentType: employeePaymentTypeSchema,
    payPeriodStart: businessDateSchema.nullable().optional(),
    payPeriodEnd: businessDateSchema.nullable().optional(),
    grossAmount: positiveAmountSchema,
    deductionAmount: nonNegativeAmountSchema.default("0"),
    advanceRecoveryAmount: nonNegativeAmountSchema.default("0"),
    recoveries: z.array(advanceRecoveryItemSchema).max(20).optional(),
    notes: z.string().trim().max(1000).optional(),
    autoApprove: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.payPeriodStart && v.payPeriodEnd && v.payPeriodEnd < v.payPeriodStart) {
      ctx.addIssue({ code: "custom", path: ["payPeriodEnd"], message: "Pay period end must be on or after start." });
    }
  });

export const approveEmployeePaymentSchema = z
  .object({
    employeePaymentId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    notes: z.string().trim().max(500).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.decision === "rejected" && !v.notes) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Provide a reason when rejecting an employee payment." });
    }
  });

export const disburseEmployeePaymentSchema = z
  .object({
    employeePaymentId: z.string().uuid(),
    accountId: z.string().uuid().optional(),
    amount: positiveAmountSchema,
    paymentDate: businessDateSchema,
    method: paymentMethodSchema,
    reference: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((v, ctx) => {
    if (v.method !== "cash" && !v.reference) {
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Reference is required for non-cash payouts." });
    }
  });

export const reverseEmployeeDisbursementSchema = z.object({
  disbursementId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});

export type CreateEmployeePaymentInput = z.input<typeof createEmployeePaymentSchema>;
export type ApproveEmployeePaymentInput = z.infer<typeof approveEmployeePaymentSchema>;
export type DisburseEmployeePaymentInput = z.infer<typeof disburseEmployeePaymentSchema>;
export type ReverseEmployeeDisbursementInput = z.infer<typeof reverseEmployeeDisbursementSchema>;
