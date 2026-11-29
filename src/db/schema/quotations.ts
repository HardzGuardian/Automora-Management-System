import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { createdAt, inList, tz, updatedAt } from "./_helpers";
import { user } from "./auth";
import { clients } from "./clients";
import { companies } from "./company";
import { employees } from "./employees";
import { files } from "./files";
import { invoices } from "./finance";
import { projects } from "./projects";

export const SERVICE_PRICING_TYPES = ["fixed", "starting_from", "hourly", "monthly", "custom"] as const;
export const DISCOUNT_TYPES = ["none", "percent", "fixed"] as const;
export const CATALOGUE_STATUSES = ["Active", "Archived"] as const;
export const QUOTATION_STATUSES = [
  "draft",
  "pending_approval",
  "sent",
  "viewed",
  "accepted",
  "rejected",
  "expired",
  "converted",
  "cancelled",
] as const;
export const TAX_MODES = ["exclusive", "inclusive"] as const;
export const COMMUNICATION_CHANNELS = ["email", "whatsapp"] as const;
export const COMMUNICATION_STATUSES = ["queued", "sent", "delivered", "read", "failed"] as const;
export const QUOTATION_DECISIONS = ["accepted", "rejected"] as const;
export const DECISION_ACTOR_TYPES = ["client_link", "internal"] as const;

export const serviceCategories = pgTable(
  "service_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    name: text("name").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    archivedAt: tz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("service_categories_id_company_unique").on(t.id, t.companyId),
    check("service_categories_name_chk", sql`length(btrim(${t.name})) > 0`),
    index("service_categories_company_idx").on(t.companyId, t.sortOrder),
  ],
);

export const quotationTemplates = pgTable(
  "quotation_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    name: text("name").notNull(),
    serviceFamily: text("service_family"),
    description: text("description"),
    currentVersionId: uuid("current_version_id"),
    status: text("status").notNull().default("Active"),
    archivedAt: tz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("quotation_templates_id_company_unique").on(t.id, t.companyId),
    check("quotation_templates_name_chk", sql`length(btrim(${t.name})) > 0`),
    check("quotation_templates_status_chk", inList("status", CATALOGUE_STATUSES)),
    index("quotation_templates_company_status_idx").on(t.companyId, t.status),
  ],
);

export const quotationTemplateVersions = pgTable(
  "quotation_template_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    templateId: uuid("template_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    htmlContent: text("html_content").notNull(),
    cssContent: text("css_content").notNull().default(""),
    headerHtml: text("header_html").notNull().default(""),
    footerHtml: text("footer_html").notNull().default(""),
    createdBy: text("created_by").references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("quotation_template_versions_id_company_unique").on(t.id, t.companyId),
    unique("quotation_template_versions_number_unique").on(t.templateId, t.versionNumber),
    foreignKey({
      columns: [t.templateId, t.companyId],
      foreignColumns: [quotationTemplates.id, quotationTemplates.companyId],
      name: "qtv_template_company_fk",
    }),
    check("qtv_version_positive_chk", sql`${t.versionNumber} > 0`),
    index("qtv_template_idx").on(t.templateId, t.versionNumber),
  ],
);

export const services = pgTable(
  "services",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    categoryId: uuid("category_id"),
    serviceCode: text("service_code").notNull(),
    name: text("name").notNull(),
    shortDescription: text("short_description"),
    fullDescription: text("full_description"),
    pricingType: text("pricing_type").notNull().default("fixed"),
    defaultPrice: numeric("default_price", { precision: 14, scale: 2 }).notNull().default("0"),
    currency: text("currency").notNull().default("INR"),
    defaultDiscountType: text("default_discount_type").notNull().default("none"),
    defaultDiscountValue: numeric("default_discount_value", { precision: 14, scale: 2 }).notNull().default("0"),
    defaultTaxRate: numeric("default_tax_rate", { precision: 7, scale: 4 }).notNull().default("0"),
    defaultDuration: text("default_duration"),
    scopeSummary: text("scope_summary"),
    deliverables: text("deliverables"),
    inclusions: text("inclusions"),
    exclusions: text("exclusions"),
    commercialTerms: text("commercial_terms"),
    templateId: uuid("template_id"),
    status: text("status").notNull().default("Active"),
    archivedAt: tz("archived_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("services_id_company_unique").on(t.id, t.companyId),
    unique("services_company_code_unique").on(t.companyId, t.serviceCode),
    foreignKey({
      columns: [t.categoryId, t.companyId],
      foreignColumns: [serviceCategories.id, serviceCategories.companyId],
      name: "services_category_company_fk",
    }),
    foreignKey({
      columns: [t.templateId, t.companyId],
      foreignColumns: [quotationTemplates.id, quotationTemplates.companyId],
      name: "services_template_company_fk",
    }),
    check("services_name_chk", sql`length(btrim(${t.name})) > 0`),
    check("services_pricing_type_chk", inList("pricing_type", SERVICE_PRICING_TYPES)),
    check("services_discount_type_chk", inList("default_discount_type", DISCOUNT_TYPES)),
    check("services_status_chk", inList("status", CATALOGUE_STATUSES)),
    check("services_default_price_chk", sql`${t.defaultPrice} >= 0`),
    check("services_default_discount_chk", sql`${t.defaultDiscountValue} >= 0`),
    check("services_default_tax_chk", sql`${t.defaultTaxRate} >= 0`),
    index("services_company_status_idx").on(t.companyId, t.status),
    index("services_category_idx").on(t.categoryId),
  ],
);

export const quotations = pgTable(
  "quotations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationNumber: text("quotation_number").notNull(),
    title: text("title").notNull(),
    clientId: uuid("client_id").notNull(),
    ownerEmployeeId: uuid("owner_employee_id").notNull(),
    status: text("status").notNull().default("draft"),
    currentVersionId: uuid("current_version_id"),
    currency: text("currency").notNull().default("INR"),
    issueDate: date("issue_date").notNull(),
    validUntil: date("valid_until").notNull(),
    taxMode: text("tax_mode").notNull().default("exclusive"),
    selectedOptionId: uuid("selected_option_id"),
    publicTokenHash: text("public_token_hash"),
    publicTokenEncrypted: text("public_token_encrypted"),
    publicTokenExpiresAt: tz("public_token_expires_at"),
    publicTokenRevokedAt: tz("public_token_revoked_at"),
    cancelReason: text("cancel_reason"),
    cancelledAt: tz("cancelled_at"),
    archivedAt: tz("archived_at"),
    createdBy: text("created_by").references(() => user.id),
    updatedBy: text("updated_by").references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("quotations_id_company_unique").on(t.id, t.companyId),
    unique("quotations_company_number_unique").on(t.companyId, t.quotationNumber),
    uniqueIndex("quotations_public_token_hash_idx")
      .on(t.publicTokenHash)
      .where(sql`${t.publicTokenHash} IS NOT NULL`),
    foreignKey({
      columns: [t.clientId, t.companyId],
      foreignColumns: [clients.id, clients.companyId],
      name: "quotations_client_company_fk",
    }),
    foreignKey({
      columns: [t.ownerEmployeeId, t.companyId],
      foreignColumns: [employees.id, employees.companyId],
      name: "quotations_owner_company_fk",
    }),
    check("quotations_title_chk", sql`length(btrim(${t.title})) > 0`),
    check("quotations_status_chk", inList("status", QUOTATION_STATUSES)),
    check("quotations_tax_mode_chk", inList("tax_mode", TAX_MODES)),
    check("quotations_dates_chk", sql`${t.issueDate} <= ${t.validUntil}`),
    index("quotations_company_status_idx").on(t.companyId, t.status),
    index("quotations_company_client_idx").on(t.companyId, t.clientId),
    index("quotations_company_valid_until_idx").on(t.companyId, t.validUntil),
  ],
);

export const quotationVersions = pgTable(
  "quotation_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationId: uuid("quotation_id").notNull(),
    versionNumber: integer("version_number").notNull(),
    templateVersionId: uuid("template_version_id"),
    clientSnapshotJson: jsonb("client_snapshot_json").notNull(),
    companySnapshotJson: jsonb("company_snapshot_json").notNull(),
    proposalOverview: text("proposal_overview").notNull().default(""),
    notes: text("notes").notNull().default(""),
    internalNotes: text("internal_notes").notNull().default(""),
    paymentTerms: text("payment_terms").notNull().default(""),
    termsAndConditions: text("terms_and_conditions").notNull().default(""),
    exclusions: text("exclusions").notNull().default(""),
    renderedHtml: text("rendered_html").notNull().default(""),
    pdfFileId: uuid("pdf_file_id"),
    createdBy: text("created_by").references(() => user.id),
    approvedBy: text("approved_by").references(() => user.id),
    approvedAt: tz("approved_at"),
    sentAt: tz("sent_at"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("quotation_versions_id_company_unique").on(t.id, t.companyId),
    unique("quotation_versions_number_unique").on(t.quotationId, t.versionNumber),
    foreignKey({
      columns: [t.quotationId, t.companyId],
      foreignColumns: [quotations.id, quotations.companyId],
      name: "qv_quotation_company_fk",
    }),
    foreignKey({
      columns: [t.templateVersionId, t.companyId],
      foreignColumns: [quotationTemplateVersions.id, quotationTemplateVersions.companyId],
      name: "qv_template_version_company_fk",
    }),
    foreignKey({
      columns: [t.pdfFileId, t.companyId],
      foreignColumns: [files.id, files.companyId],
      name: "qv_pdf_file_company_fk",
    }),
    check("qv_version_positive_chk", sql`${t.versionNumber} > 0`),
    index("qv_quotation_idx").on(t.quotationId, t.versionNumber),
  ],
);

export const quotationOptions = pgTable(
  "quotation_options",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationVersionId: uuid("quotation_version_id").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    scopeOfWork: text("scope_of_work").notNull().default(""),
    deliverables: text("deliverables").notNull().default(""),
    inclusions: text("inclusions").notNull().default(""),
    exclusions: text("exclusions").notNull().default(""),
    deliveryTimeline: text("delivery_timeline").notNull().default(""),
    paymentTerms: text("payment_terms").notNull().default(""),
    isRecommended: boolean("is_recommended").notNull().default(false),
    position: integer("position").notNull().default(0),
    subtotal: numeric("subtotal", { precision: 14, scale: 2 }).notNull().default("0"),
    discountTotal: numeric("discount_total", { precision: 14, scale: 2 }).notNull().default("0"),
    taxTotal: numeric("tax_total", { precision: 14, scale: 2 }).notNull().default("0"),
    adjustmentTotal: numeric("adjustment_total", { precision: 14, scale: 2 }).notNull().default("0"),
    grandTotal: numeric("grand_total", { precision: 14, scale: 2 }).notNull().default("0"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("quotation_options_id_company_unique").on(t.id, t.companyId),
    foreignKey({
      columns: [t.quotationVersionId, t.companyId],
      foreignColumns: [quotationVersions.id, quotationVersions.companyId],
      name: "qo_version_company_fk",
    }),
    check("qo_title_chk", sql`length(btrim(${t.title})) > 0`),
    check("qo_subtotal_nonneg_chk", sql`${t.subtotal} >= 0`),
    check("qo_discount_nonneg_chk", sql`${t.discountTotal} >= 0`),
    check("qo_tax_nonneg_chk", sql`${t.taxTotal} >= 0`),
    check("qo_grand_total_nonneg_chk", sql`${t.grandTotal} >= 0`),
    index("qo_version_idx").on(t.quotationVersionId, t.position),
  ],
);

/**
 * Option-scoped quoted line items (both single-option and multi-option quotations store items under
 * their option row so server-side pricing, snapshots, and selection remain uniform).
 */
export const quotationItems = pgTable(
  "quotation_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationVersionId: uuid("quotation_version_id").notNull(),
    optionId: uuid("option_id").notNull(),
    serviceId: uuid("service_id"),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    scopeSnapshot: text("scope_snapshot").notNull().default(""),
    deliverablesSnapshot: text("deliverables_snapshot").notNull().default(""),
    quantity: numeric("quantity", { precision: 14, scale: 4 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
    costPrice: numeric("cost_price", { precision: 14, scale: 2 }),
    discountType: text("discount_type").notNull().default("none"),
    discountValue: numeric("discount_value", { precision: 14, scale: 2 }).notNull().default("0"),
    taxRate: numeric("tax_rate", { precision: 7, scale: 4 }).notNull().default("0"),
    subtotal: numeric("subtotal", { precision: 14, scale: 2 }).notNull(),
    discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    taxAmount: numeric("tax_amount", { precision: 14, scale: 2 }).notNull().default("0"),
    lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
    position: integer("position").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    unique("quotation_items_id_company_unique").on(t.id, t.companyId),
    foreignKey({
      columns: [t.quotationVersionId, t.companyId],
      foreignColumns: [quotationVersions.id, quotationVersions.companyId],
      name: "qi_version_company_fk",
    }),
    foreignKey({
      columns: [t.optionId, t.companyId],
      foreignColumns: [quotationOptions.id, quotationOptions.companyId],
      name: "qi_option_company_fk",
    }),
    foreignKey({
      columns: [t.serviceId, t.companyId],
      foreignColumns: [services.id, services.companyId],
      name: "qi_service_company_fk",
    }),
    check("qi_title_chk", sql`length(btrim(${t.title})) > 0`),
    check("qi_quantity_pos_chk", sql`${t.quantity} > 0`),
    check("qi_unit_price_nonneg_chk", sql`${t.unitPrice} >= 0`),
    check("qi_cost_price_nonneg_chk", sql`${t.costPrice} IS NULL OR ${t.costPrice} >= 0`),
    check("qi_discount_type_chk", inList("discount_type", DISCOUNT_TYPES)),
    check("qi_discount_value_nonneg_chk", sql`${t.discountValue} >= 0`),
    check("qi_tax_rate_nonneg_chk", sql`${t.taxRate} >= 0`),
    check("qi_subtotal_nonneg_chk", sql`${t.subtotal} >= 0`),
    check("qi_discount_amount_nonneg_chk", sql`${t.discountAmount} >= 0`),
    check("qi_discount_within_subtotal_chk", sql`${t.discountAmount} <= ${t.subtotal}`),
    check("qi_tax_amount_nonneg_chk", sql`${t.taxAmount} >= 0`),
    check("qi_line_total_nonneg_chk", sql`${t.lineTotal} >= 0`),
    index("qi_option_idx").on(t.optionId, t.position),
    index("qi_version_idx").on(t.quotationVersionId),
  ],
);

export const quotationCommunications = pgTable(
  "quotation_communications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationId: uuid("quotation_id").notNull(),
    quotationVersionId: uuid("quotation_version_id").notNull(),
    channel: text("channel").notNull(),
    recipient: text("recipient").notNull(),
    subjectOrTemplate: text("subject_or_template").notNull().default(""),
    messagePreview: text("message_preview").notNull().default(""),
    status: text("status").notNull().default("queued"),
    providerMessageId: text("provider_message_id"),
    errorMessage: text("error_message"),
    retriedFromId: uuid("retried_from_id"),
    sentBy: text("sent_by").references(() => user.id),
    sentAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("quotation_comms_id_company_unique").on(t.id, t.companyId),
    foreignKey({
      columns: [t.quotationId, t.companyId],
      foreignColumns: [quotations.id, quotations.companyId],
      name: "qc_quotation_company_fk",
    }),
    foreignKey({
      columns: [t.quotationVersionId, t.companyId],
      foreignColumns: [quotationVersions.id, quotationVersions.companyId],
      name: "qc_version_company_fk",
    }),
    check("qc_channel_chk", inList("channel", COMMUNICATION_CHANNELS)),
    check("qc_status_chk", inList("status", COMMUNICATION_STATUSES)),
    index("qc_quotation_idx").on(t.quotationId, t.sentAt),
    index("qc_provider_msg_idx").on(t.providerMessageId),
  ],
);

export const quotationDecisions = pgTable(
  "quotation_decisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationId: uuid("quotation_id").notNull(),
    quotationVersionId: uuid("quotation_version_id").notNull(),
    selectedOptionId: uuid("selected_option_id"),
    decision: text("decision").notNull(),
    comment: text("comment"),
    actorType: text("actor_type").notNull().default("client_link"),
    evidenceJson: jsonb("evidence_json").notNull().default({}),
    decidedAt: createdAt(),
  },
  (t) => [
    unique("quotation_decisions_id_company_unique").on(t.id, t.companyId),
    foreignKey({
      columns: [t.quotationId, t.companyId],
      foreignColumns: [quotations.id, quotations.companyId],
      name: "qd_quotation_company_fk",
    }),
    foreignKey({
      columns: [t.quotationVersionId, t.companyId],
      foreignColumns: [quotationVersions.id, quotationVersions.companyId],
      name: "qd_version_company_fk",
    }),
    foreignKey({
      columns: [t.selectedOptionId, t.companyId],
      foreignColumns: [quotationOptions.id, quotationOptions.companyId],
      name: "qd_option_company_fk",
    }),
    check("qd_decision_chk", inList("decision", QUOTATION_DECISIONS)),
    check("qd_actor_type_chk", inList("actor_type", DECISION_ACTOR_TYPES)),
    index("qd_quotation_idx").on(t.quotationId, t.decidedAt),
  ],
);

export const quotationProjectLinks = pgTable(
  "quotation_project_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => companies.id),
    quotationId: uuid("quotation_id").notNull(),
    quotationVersionId: uuid("quotation_version_id").notNull(),
    selectedOptionId: uuid("selected_option_id").notNull(),
    projectId: uuid("project_id").notNull(),
    invoiceId: uuid("invoice_id"),
    convertedBy: text("converted_by").references(() => user.id),
    convertedAt: createdAt(),
  },
  (t) => [
    unique("qpl_company_quotation_unique").on(t.companyId, t.quotationId),
    foreignKey({
      columns: [t.quotationId, t.companyId],
      foreignColumns: [quotations.id, quotations.companyId],
      name: "qpl_quotation_company_fk",
    }),
    foreignKey({
      columns: [t.quotationVersionId, t.companyId],
      foreignColumns: [quotationVersions.id, quotationVersions.companyId],
      name: "qpl_version_company_fk",
    }),
    foreignKey({
      columns: [t.selectedOptionId, t.companyId],
      foreignColumns: [quotationOptions.id, quotationOptions.companyId],
      name: "qpl_option_company_fk",
    }),
    foreignKey({
      columns: [t.projectId, t.companyId],
      foreignColumns: [projects.id, projects.companyId],
      name: "qpl_project_company_fk",
    }),
    foreignKey({
      columns: [t.invoiceId, t.companyId],
      foreignColumns: [invoices.id, invoices.companyId],
      name: "qpl_invoice_company_fk",
    }),
    index("qpl_project_idx").on(t.projectId),
  ],
);
