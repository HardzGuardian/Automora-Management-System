import { z } from "zod";
import { businessDateSchema, paymentMethodSchema, positiveAmountSchema } from "../validation";

export const receiptAllocationItemSchema = z.object({
  invoiceId: z.string().uuid(),
  amount: positiveAmountSchema,
});

export const createReceiptSchema = z
  .object({
    invoiceId: z.string().uuid().optional(),
    clientId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    isAdvance: z.boolean().optional(),
    allocations: z.array(receiptAllocationItemSchema).max(50).optional(),
    amount: positiveAmountSchema,
    paymentDate: businessDateSchema,
    method: paymentMethodSchema,
    reference: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    status: z.enum(["pending", "confirmed"]).default("pending"),
    idempotencyKey: z.string().uuid(),
  })
  .superRefine((value, context) => {
    if (value.method !== "cash" && !value.reference) {
      context.addIssue({
        code: "custom",
        path: ["reference"],
        message: "Reference is required for this payment method.",
      });
    }
    if (!value.invoiceId && !value.clientId) {
      context.addIssue({
        code: "custom",
        path: ["clientId"],
        message: "Specify an invoice or client.",
      });
    }
  });

export const allocateAdvanceSchema = z.object({
  paymentId: z.string().uuid(),
  allocations: z.array(receiptAllocationItemSchema).min(1).max(50),
});

export const receiptDtoSchema = z.object({
  id: z.string().uuid(),
  clientId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().nullable(),
  accountId: z.string().uuid().nullable().optional(),
  isAdvance: z.boolean().optional(),
  amount: positiveAmountSchema,
  paymentDate: businessDateSchema,
  method: paymentMethodSchema,
  reference: z.string().nullable(),
  notes: z.string().nullable(),
  status: z.enum(["pending", "confirmed", "reversed"]),
});

export const confirmReceiptSchema = z.object({ paymentId: z.string().uuid() });
export const reverseReceiptSchema = z.object({
  paymentId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});
export const receiptListSchema = z.object({
  page: z.number().int().positive().max(Number.MAX_SAFE_INTEGER / 100).default(1),
  pageSize: z.number().int().positive().max(100).default(25),
  invoiceId: z.string().uuid().optional(),
  clientId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  isAdvance: z.boolean().optional(),
  status: z.enum(["pending", "confirmed", "reversed"]).optional(),
});

export type CreateReceiptInput = z.infer<typeof createReceiptSchema>;
export type AllocateAdvanceInput = z.infer<typeof allocateAdvanceSchema>;
export type ReceiptDTOInput = z.infer<typeof receiptDtoSchema>;
export type ReverseReceiptInput = z.infer<typeof reverseReceiptSchema>;
export type ReceiptListInput = z.infer<typeof receiptListSchema>;
export type ReceiptListQueryInput = z.input<typeof receiptListSchema>;
