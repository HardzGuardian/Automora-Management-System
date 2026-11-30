import { z } from "zod";
import { businessDateSchema, positiveAmountSchema } from "../validation";

export const transactionDirectionSchema = z.enum(["inflow", "outflow"]);
export const transactionCategorySchema = z.enum([
  "invoice_receipt",
  "client_advance",
  "expense_payment",
  "partner_reimbursement",
  "employee_payment",
  "client_refund",
  "payee_refund",
  "transfer_in",
  "transfer_out",
  "opening_balance",
  "adjustment",
]);

export const transactionListSchema = z.object({
  page: z.number().int().positive().max(10000).default(1),
  pageSize: z.number().int().positive().max(200).default(50),
  dateFrom: businessDateSchema.optional(),
  dateTo: businessDateSchema.optional(),
  accountId: z.string().uuid().optional(),
  direction: transactionDirectionSchema.optional(),
  category: transactionCategorySchema.optional(),
  status: z.enum(["posted", "reversed"]).optional(),
  clientId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  payeeId: z.string().uuid().optional(),
  employeeId: z.string().uuid().optional(),
  search: z.string().trim().max(200).optional(),
  minAmount: positiveAmountSchema.optional(),
  maxAmount: positiveAmountSchema.optional(),
  reconciled: z.enum(["all", "reconciled", "unreconciled"]).default("all"),
});

export type TransactionListInput = z.infer<typeof transactionListSchema>;
export type TransactionListQueryInput = z.input<typeof transactionListSchema>;
