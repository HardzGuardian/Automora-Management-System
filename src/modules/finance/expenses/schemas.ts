import { z } from "zod";

export const createExpenseCategorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional(),
});

const attachmentMimeByExtension = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  txt: "text/plain",
} as const;

export const expenseAttachmentSchema = z.object({
  fileName: z.string().trim().min(1).max(255).refine((name) => !/[\\/\u0000-\u001f]/.test(name), "File name must not contain a path."),
  contentType: z.string().min(1).max(150),
  size: z.number().int().positive().max(10 * 1024 * 1024),
}).superRefine((input, context) => {
  const extension = input.fileName.split(".").pop()?.toLowerCase() ?? "";
  const expectedType = attachmentMimeByExtension[extension as keyof typeof attachmentMimeByExtension];
  if (!expectedType || input.contentType.toLowerCase() !== expectedType) {
    context.addIssue({ code: "custom", path: ["contentType"], message: "File type is not allowed." });
  }
});

export type ExpenseAttachmentInput = z.infer<typeof expenseAttachmentSchema>;

const uuid = z.string().uuid();
const amount = z.string().max(128).regex(/^\d+(?:\.\d{1,2})?$/).refine((value) => {
  const whole = value.split(".")[0]?.replace(/^0+/, "") || "0";
  return whole.length <= 12 && /[1-9]/.test(value);
}, "Amount must be positive and fit NUMERIC(14,2).");
const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid date.");

export const expenseAllocationInputSchema = z
  .object({
    projectId: uuid.nullable().optional(),
    department: z.string().trim().max(120).nullable().optional(),
    allocationPercent: z.string().regex(/^\d+(?:\.\d{1,4})?$/).nullable().optional(),
    allocationAmount: amount,
    notes: z.string().trim().max(500).nullable().optional(),
  })
  .refine((v) => Boolean(v.projectId) || Boolean(v.department), {
    message: "Each allocation must target a project or department.",
  });

export const expenseFieldsSchema = z.object({
  categoryId: uuid,
  projectId: uuid.nullable().optional(),
  payeeId: uuid.nullable().optional(),
  payee: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2000),
  expenseDate: businessDate,
  dueDate: businessDate.nullable().optional(),
  total: amount,
  fundingSource: z.enum(["company_account", "partner_personal", "employee_advance"]).default("company_account"),
  partnerEmployeeId: uuid.nullable().optional(),
  allocations: z.array(expenseAllocationInputSchema).max(50).optional(),
});

export const createExpenseSchema = expenseFieldsSchema.extend({ idempotencyKey: uuid });
export const updateExpenseSchema = expenseFieldsSchema.extend({ expenseId: uuid });
export const expenseDtoSchema = z.object({
  id: uuid,
  expenseCode: z.string(),
  categoryId: uuid,
  projectId: uuid.nullable(),
  payeeId: uuid.nullable().optional(),
  payee: z.string(),
  description: z.string(),
  expenseDate: businessDate,
  dueDate: businessDate.nullable(),
  total: amount,
  status: z.enum(["unpaid", "partially_paid", "paid"]),
  fundingSource: z.enum(["company_account", "partner_personal", "employee_advance"]).optional(),
  approvalStatus: z.enum(["not_required", "pending", "approved", "rejected"]).optional(),
});
export const expenseListSchema = z.object({
  page: z.number().int().positive().max(Number.MAX_SAFE_INTEGER / 100).default(1),
  pageSize: z.number().int().positive().max(100).default(25),
  categoryId: uuid.optional(),
  projectId: uuid.optional(),
  status: z.enum(["unpaid", "partially_paid", "paid"]).optional(),
});

export type ExpenseFields = z.infer<typeof expenseFieldsSchema>;
export type CreateExpenseInput = z.input<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.input<typeof updateExpenseSchema>;
export type ExpenseListInput = z.infer<typeof expenseListSchema>;
export type ExpenseListQueryInput = z.input<typeof expenseListSchema>;
