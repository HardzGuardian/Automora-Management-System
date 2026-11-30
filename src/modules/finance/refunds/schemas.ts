import { z } from "zod";
import { businessDateSchema, paymentMethodSchema, positiveAmountSchema } from "../validation";

export const createClientRefundSchema = z
  .object({
    clientId: z.string().uuid(),
    invoiceId: z.string().uuid().optional(),
    paymentId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    amount: positiveAmountSchema,
    refundDate: businessDateSchema,
    method: paymentMethodSchema,
    reference: z.string().trim().max(120).optional(),
    reason: z.string().trim().min(1, "Refund reason is required.").max(500),
    status: z.enum(["pending", "confirmed"]).default("confirmed"),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((v, ctx) => {
    if (v.method !== "cash" && !v.reference) {
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Reference is required for non-cash refunds." });
    }
  });

export const createPayeeRefundSchema = z
  .object({
    payeeId: z.string().uuid().optional(),
    expenseId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    amount: positiveAmountSchema,
    refundDate: businessDateSchema,
    method: paymentMethodSchema,
    reference: z.string().trim().max(120).optional(),
    reason: z.string().trim().min(1, "Refund reason is required.").max(500),
    status: z.enum(["pending", "confirmed"]).default("confirmed"),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((v, ctx) => {
    if (!v.payeeId && !v.expenseId) {
      ctx.addIssue({ code: "custom", path: ["payeeId"], message: "Specify a payee or expense." });
    }
    if (v.method !== "cash" && !v.reference) {
      ctx.addIssue({ code: "custom", path: ["reference"], message: "Reference is required for non-cash refunds." });
    }
  });

export const reverseRefundSchema = z.object({
  refundId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});

export type CreateClientRefundInput = z.input<typeof createClientRefundSchema>;
export type CreatePayeeRefundInput = z.input<typeof createPayeeRefundSchema>;
export type ReverseRefundInput = z.infer<typeof reverseRefundSchema>;
