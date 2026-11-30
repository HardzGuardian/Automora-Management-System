import { z } from "zod";
import {
  businessDateSchema,
  nonNegativeAmountSchema,
  paymentMethodSchema,
  positiveAmountSchema,
  signedAmountSchema,
} from "../validation";

export const accountTypeSchema = z.enum(["bank", "cash", "upi_wallet", "credit_card", "petty_cash", "other"]);

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, "Account name is required.").max(120),
  code: z.string().trim().max(40).optional(),
  type: accountTypeSchema.default("bank"),
  openingBalance: signedAmountSchema.default("0"),
  openingBalanceDate: businessDateSchema.optional(),
  institutionName: z.string().trim().max(120).optional(),
  accountNumberLast4: z.string().trim().regex(/^\d{4}$/, "Enter last 4 digits.").optional().or(z.literal("")),
  upiId: z.string().trim().max(120).optional(),
  isDefault: z.boolean().default(false),
});

export const updateAccountSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  code: z.string().trim().max(40).nullable().optional(),
  type: accountTypeSchema.optional(),
  openingBalance: signedAmountSchema.optional(),
  openingBalanceDate: businessDateSchema.nullable().optional(),
  institutionName: z.string().trim().max(120).nullable().optional(),
  accountNumberLast4: z.string().trim().regex(/^\d{4}$/).nullable().optional().or(z.literal("")),
  upiId: z.string().trim().max(120).nullable().optional(),
  isDefault: z.boolean().optional(),
  isActive: z.boolean().optional(),
});

export const createTransferSchema = z
  .object({
    fromAccountId: z.string().uuid(),
    toAccountId: z.string().uuid(),
    amount: positiveAmountSchema,
    transferDate: businessDateSchema,
    method: paymentMethodSchema.default("bank_transfer"),
    reference: z.string().trim().max(120).optional(),
    notes: z.string().trim().max(1000).optional(),
    idempotencyKey: z.string().uuid(),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: "Source and destination accounts must be different.",
    path: ["toAccountId"],
  });

export const reverseTransferSchema = z.object({
  transferId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
});

export const startReconciliationSchema = z
  .object({
    accountId: z.string().uuid(),
    statementStartDate: businessDateSchema,
    statementEndDate: businessDateSchema,
    statementOpeningBalance: signedAmountSchema,
    statementClosingBalance: signedAmountSchema,
    notes: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.statementEndDate >= v.statementStartDate, {
    message: "Statement end date must be on or after start date.",
    path: ["statementEndDate"],
  });

export const csvColumnMappingSchema = z.object({
  dateColumn: z.string().trim().min(1),
  descriptionColumn: z.string().trim().min(1),
  referenceColumn: z.string().trim().optional(),
  amountMode: z.enum(["signed", "split_debit_credit"]),
  amountColumn: z.string().trim().optional(),
  debitColumn: z.string().trim().optional(),
  creditColumn: z.string().trim().optional(),
});

export const matchReconciliationLineSchema = z.object({
  reconciliationId: z.string().uuid(),
  lineId: z.string().uuid(),
  matchedTransactionId: z.string().uuid().nullable(),
  matchStatus: z.enum(["matched", "unmatched", "excluded"]),
  notes: z.string().trim().max(500).optional(),
});

export const completeReconciliationSchema = z.object({
  reconciliationId: z.string().uuid(),
  notes: z.string().trim().max(1000).optional(),
});

export type CreateAccountInput = z.input<typeof createAccountSchema>;
export type UpdateAccountInput = z.input<typeof updateAccountSchema>;
export type CreateTransferInput = z.input<typeof createTransferSchema>;
export type ReverseTransferInput = z.infer<typeof reverseTransferSchema>;
export type StartReconciliationInput = z.infer<typeof startReconciliationSchema>;
export type CsvColumnMappingInput = z.input<typeof csvColumnMappingSchema>;
export type MatchReconciliationLineInput = z.infer<typeof matchReconciliationLineSchema>;
export { nonNegativeAmountSchema };
