import { z } from "zod";
import { paymentMethodSchema } from "../validation";

export const payeeTypeSchema = z.enum(["vendor", "contractor", "partner", "utility", "subscription", "government", "other"]);

export const createPayeeSchema = z.object({
  name: z.string().trim().min(1, "Payee name is required.").max(160),
  type: payeeTypeSchema.default("vendor"),
  email: z.string().trim().email().max(160).optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional(),
  taxId: z.string().trim().max(60).optional(),
  defaultCategoryId: z.string().uuid().nullable().optional(),
  defaultPaymentMethod: paymentMethodSchema.nullable().optional(),
  notes: z.string().trim().max(1000).optional(),
});

export const updatePayeeSchema = createPayeeSchema.partial().extend({
  isActive: z.boolean().optional(),
});

export type CreatePayeeInput = z.input<typeof createPayeeSchema>;
export type UpdatePayeeInput = z.input<typeof updatePayeeSchema>;
