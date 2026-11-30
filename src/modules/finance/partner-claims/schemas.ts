import { z } from "zod";
import { businessDateSchema, paymentMethodSchema, positiveAmountSchema } from "../validation";

export const submitPartnerClaimSchema = z.object({
  partnerEmployeeId: z.string().uuid().optional(),
  categoryId: z.string().uuid(),
  projectId: z.string().uuid().nullable().optional(),
  payeeName: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000),
  expenseDate: businessDateSchema,
  amount: positiveAmountSchema,
  receiptFileId: z.string().uuid().nullable().optional(),
  idempotencyKey: z.string().uuid(),
});

export const reviewPartnerClaimSchema = z
  .object({
    claimId: z.string().uuid(),
    decision: z.enum(["approved", "rejected", "queried"]),
    notes: z.string().trim().max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.decision !== "approved" && !v.notes) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Provide notes when rejecting or querying a claim." });
    }
  });

export const reimbursePartnerClaimSchema = z
  .object({
    claimId: z.string().uuid(),
    accountId: z.string().uuid().optional(),
    amount: positiveAmountSchema,
    reimbursementDate: businessDateSchema,
    method: paymentMethodSchema,
    reference: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((v, ctx) => {
    if (v.method !== "cash" && !v.reference) {
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Reference is required for non-cash reimbursement." });
    }
  });

export const reverseReimbursementSchema = z.object({
  reimbursementId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});

export type SubmitPartnerClaimInput = z.infer<typeof submitPartnerClaimSchema>;
export type ReviewPartnerClaimInput = z.infer<typeof reviewPartnerClaimSchema>;
export type ReimbursePartnerClaimInput = z.infer<typeof reimbursePartnerClaimSchema>;
export type ReverseReimbursementInput = z.infer<typeof reverseReimbursementSchema>;
