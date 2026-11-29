import { z } from "zod";
import {
  CATALOGUE_STATUSES,
  DISCOUNT_TYPES,
  QUOTATION_DECISIONS,
  QUOTATION_STATUSES,
  SERVICE_PRICING_TYPES,
  TAX_MODES,
} from "@/db/schema/quotations";

export const QUOTATION_STATUS_VALUES = QUOTATION_STATUSES;

const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional()
    .transform((v) => v ?? null);

const reqText = (label: string, max: number) =>
  z.string().trim().min(1, `${label} is required`).max(max);

const decimalString = (label: string, opts: { allowZero?: boolean } = {}) =>
  z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d{1,4})?$/, `${label} must be a valid non-negative number`)
    .refine((v) => (opts.allowZero ? true : Number(v) > 0), `${label} must be greater than 0`);

const moneyString = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d{1,2})?$/, `${label} must be a valid amount (up to 2 decimals)`);

const signedMoneyString = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^-?\d+(?:\.\d{1,2})?$/, `${label} must be a valid adjustment amount (up to 2 decimals)`);

export const createServiceCategorySchema = z.object({
  name: reqText("Category name", 100),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
});

export const createServiceSchema = z.object({
  categoryId: z.string().uuid().nullable().optional().transform((v) => v ?? null),
  serviceCode: optText(40),
  name: reqText("Service name", 160),
  shortDescription: optText(400),
  fullDescription: optText(4000),
  pricingType: z.enum(SERVICE_PRICING_TYPES).default("fixed"),
  defaultPrice: moneyString("Default price").default("0"),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code")
    .default("INR"),
  defaultDiscountType: z.enum(DISCOUNT_TYPES).default("none"),
  defaultDiscountValue: moneyString("Default discount").default("0"),
  defaultTaxRate: decimalString("Tax rate", { allowZero: true }).default("0"),
  defaultDuration: optText(120),
  scopeSummary: optText(8000),
  deliverables: optText(8000),
  inclusions: optText(4000),
  exclusions: optText(4000),
  commercialTerms: optText(4000),
  templateId: z.string().uuid().nullable().optional().transform((v) => v ?? null),
});

export const updateServiceSchema = createServiceSchema.partial().extend({
  status: z.enum(CATALOGUE_STATUSES).optional(),
});

export const listServicesSchema = z.object({
  search: z.string().trim().optional(),
  categoryId: z.string().uuid().optional(),
  status: z.enum(CATALOGUE_STATUSES).optional(),
  includeArchived: z.boolean().default(false),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const createTemplateSchema = z.object({
  name: reqText("Template name", 160),
  serviceFamily: optText(120),
  description: optText(500),
  htmlContent: reqText("HTML template", 100000),
  cssContent: z.string().max(40000).default(""),
  headerHtml: z.string().max(20000).default(""),
  footerHtml: z.string().max(20000).default(""),
});

export const updateTemplateSchema = createTemplateSchema.partial().extend({
  status: z.enum(CATALOGUE_STATUSES).optional(),
});

export const quotationItemInputSchema = z.object({
  serviceId: z.string().uuid().nullable().optional().transform((v) => v ?? null),
  title: reqText("Item title", 200),
  description: z.string().trim().max(4000).default(""),
  scopeSnapshot: z.string().trim().max(8000).default(""),
  deliverablesSnapshot: z.string().trim().max(8000).default(""),
  quantity: decimalString("Quantity").default("1"),
  unitPrice: moneyString("Unit price"),
  costPrice: moneyString("Cost price").nullable().optional().transform((v) => v ?? null),
  discountType: z.enum(DISCOUNT_TYPES).default("none"),
  discountValue: moneyString("Discount value").default("0"),
  taxRate: decimalString("Tax rate", { allowZero: true }).default("0"),
});

export const quotationOptionInputSchema = z.object({
  title: reqText("Option title", 120),
  description: z.string().trim().max(2000).default(""),
  scopeOfWork: z.string().trim().max(12000).default(""),
  deliverables: z.string().trim().max(12000).default(""),
  inclusions: z.string().trim().max(6000).default(""),
  exclusions: z.string().trim().max(6000).default(""),
  deliveryTimeline: z.string().trim().max(200).default(""),
  paymentTerms: z.string().trim().max(4000).default(""),
  isRecommended: z.boolean().default(false),
  adjustmentTotal: signedMoneyString("Adjustment").default("0"),
  items: z.array(quotationItemInputSchema).min(1, "Each pricing option must have at least one line item"),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format");

export const createQuotationSchema = z.object({
  clientId: z.string().uuid("Select a valid client"),
  ownerEmployeeId: z.string().uuid().optional(),
  title: reqText("Quotation title", 200),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code")
    .optional(),
  issueDate: isoDate.optional(),
  validUntil: isoDate.optional(),
  taxMode: z.enum(TAX_MODES).default("exclusive"),
  templateId: z.string().uuid().nullable().optional().transform((v) => v ?? null),
  proposalOverview: z.string().trim().max(8000).default(""),
  notes: z.string().trim().max(4000).default(""),
  internalNotes: z.string().trim().max(4000).default(""),
  paymentTerms: z.string().trim().max(4000).default(""),
  termsAndConditions: z.string().trim().max(12000).default(""),
  exclusions: z.string().trim().max(6000).default(""),
  options: z.array(quotationOptionInputSchema).min(1, "Add at least one pricing option"),
});

export const updateQuotationSchema = createQuotationSchema;

export const listQuotationsSchema = z.object({
  search: z.string().trim().optional(),
  status: z.enum(QUOTATION_STATUSES).optional(),
  clientId: z.string().uuid().optional(),
  ownerEmployeeId: z.string().uuid().optional(),
  fromDate: isoDate.optional(),
  toDate: isoDate.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const sendEmailSchema = z.object({
  to: z.string().trim().email("Enter a valid client email"),
  subject: reqText("Email subject", 200),
  message: reqText("Email message", 8000),
  idempotencyKey: z.string().uuid().optional(),
  retriedFromId: z.string().uuid().optional(),
});

export const sendWhatsAppSchema = z.object({
  to: z
    .string()
    .trim()
    .regex(/^\+?[1-9]\d{6,15}$/, "Enter a valid phone number in international format (e.g. +919820011002)"),
  message: reqText("WhatsApp message", 4000),
  templateName: optText(120),
  idempotencyKey: z.string().uuid().optional(),
  retriedFromId: z.string().uuid().optional(),
});

export const publicDecisionSchema = z.object({
  decision: z.enum(QUOTATION_DECISIONS),
  selectedOptionId: z.string().uuid().nullable().optional().transform((v) => v ?? null),
  comment: optText(2000),
});

export const convertToProjectSchema = z.object({
  name: reqText("Project name", 200),
  ownerEmployeeId: z.string().uuid("Select a project owner"),
  startDate: isoDate.nullable().optional().transform((v) => v ?? null),
  dueDate: isoDate.nullable().optional().transform((v) => v ?? null),
  teamIds: z.array(z.string().uuid()).default([]),
  milestones: z
    .array(
      z.object({
        name: reqText("Milestone name", 160),
        dueDate: isoDate.nullable().optional().transform((v) => v ?? null),
      }),
    )
    .default([]),
  idempotencyKey: z.string().uuid().optional(),
});

export const prepareInvoiceSchema = z.object({
  mode: z.enum(["full", "advance"]).default("full"),
  advancePercent: z.coerce.number().min(1).max(99).optional(),
  dueDate: isoDate.optional(),
});

export type CreateServiceInput = z.input<typeof createServiceSchema>;
export type UpdateServiceInput = z.input<typeof updateServiceSchema>;
export type CreateTemplateInput = z.input<typeof createTemplateSchema>;
export type UpdateTemplateInput = z.input<typeof updateTemplateSchema>;
export type CreateQuotationInput = z.input<typeof createQuotationSchema>;
export type UpdateQuotationInput = z.input<typeof updateQuotationSchema>;
export type QuotationOptionInput = z.input<typeof quotationOptionInputSchema>;
export type QuotationItemInput = z.input<typeof quotationItemInputSchema>;
