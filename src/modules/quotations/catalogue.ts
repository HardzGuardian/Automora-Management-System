import "server-only";
import { and, asc, count, eq, ilike, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { db, withTransaction, type Tx } from "@/db";
import { quotationTemplates, serviceCategories, services } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { requirePermission } from "@/lib/permissions";
import { audit } from "@/modules/audit";
import {
  createServiceCategorySchema,
  createServiceSchema,
  listServicesSchema,
  updateServiceSchema,
  type CreateServiceInput,
  type UpdateServiceInput,
} from "./schemas";

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export type ServiceCategoryDTO = {
  id: string;
  name: string;
  sortOrder: number;
  archived: boolean;
};

export type ServiceDTO = {
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  serviceCode: string;
  name: string;
  shortDescription: string | null;
  fullDescription: string | null;
  pricingType: string;
  defaultPrice: string;
  currency: string;
  defaultDiscountType: string;
  defaultDiscountValue: string;
  defaultTaxRate: string;
  defaultDuration: string | null;
  scopeSummary: string | null;
  deliverables: string | null;
  inclusions: string | null;
  exclusions: string | null;
  commercialTerms: string | null;
  templateId: string | null;
  status: string;
  archived: boolean;
};

async function nextServiceCode(tx: Pick<Tx, "select">, companyId: string): Promise<string> {
  const existing = await tx
    .select({ code: services.serviceCode })
    .from(services)
    .where(eq(services.companyId, companyId));
  let maxNum = 0;
  for (const row of existing) {
    const m = /^SRV-(\d+)$/.exec(row.code);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `SRV-${String(maxNum + 1).padStart(4, "0")}`;
}

export async function listServiceCategories(actor: Actor, includeArchived = false): Promise<ServiceCategoryDTO[]> {
  if (!actor.permissions.has("quotation.view") && !actor.permissions.has("quotation.manage_services") && !actor.permissions.has("quotation.create")) {
    throw new DomainError("FORBIDDEN", "You do not have access to service categories.");
  }
  const rows = await db
    .select()
    .from(serviceCategories)
    .where(and(eq(serviceCategories.companyId, actor.companyId), includeArchived ? undefined : isNull(serviceCategories.archivedAt)))
    .orderBy(asc(serviceCategories.sortOrder), asc(serviceCategories.name));
  return rows.map((r) => ({ id: r.id, name: r.name, sortOrder: r.sortOrder, archived: r.archivedAt !== null }));
}

export async function createServiceCategory(actor: Actor, input: { name: string; sortOrder?: number }): Promise<ServiceCategoryDTO> {
  requirePermission(actor, "quotation.manage_services");
  const data = createServiceCategorySchema.parse(input);
  return withTransaction(async (tx) => {
    const [dup] = await tx
      .select({ id: serviceCategories.id })
      .from(serviceCategories)
      .where(
        and(
          eq(serviceCategories.companyId, actor.companyId),
          isNull(serviceCategories.archivedAt),
          sql`lower(btrim(${serviceCategories.name})) = lower(btrim(${data.name}))`,
        ),
      )
      .limit(1);
    if (dup) throw new DomainError("CONFLICT", "A service category with this name already exists.");
    const [row] = await tx
      .insert(serviceCategories)
      .values({ companyId: actor.companyId, name: data.name, sortOrder: data.sortOrder })
      .returning();
    await audit.record(tx, { actor, entity: "service_category", entityId: row.id, action: "service_category.created", after: row });
    return { id: row.id, name: row.name, sortOrder: row.sortOrder, archived: false };
  });
}

export async function updateServiceCategory(
  actor: Actor,
  id: string,
  input: { name?: string; sortOrder?: number; archived?: boolean },
): Promise<ServiceCategoryDTO> {
  requirePermission(actor, "quotation.manage_services");
  return withTransaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(serviceCategories)
      .where(and(eq(serviceCategories.id, id), eq(serviceCategories.companyId, actor.companyId)))
      .limit(1);
    if (!before) throw new DomainError("NOT_FOUND", "Service category not found.");

    const name = input.name !== undefined ? createServiceCategorySchema.shape.name.parse(input.name) : before.name;
    const sortOrder = input.sortOrder !== undefined ? createServiceCategorySchema.shape.sortOrder.parse(input.sortOrder) : before.sortOrder;

    if (name !== before.name) {
      const [dup] = await tx
        .select({ id: serviceCategories.id })
        .from(serviceCategories)
        .where(
          and(
            eq(serviceCategories.companyId, actor.companyId),
            isNull(serviceCategories.archivedAt),
            ne(serviceCategories.id, id),
            sql`lower(btrim(${serviceCategories.name})) = lower(btrim(${name}))`,
          ),
        )
        .limit(1);
      if (dup) throw new DomainError("CONFLICT", "A service category with this name already exists.");
    }

    const archivedAt = input.archived === undefined ? before.archivedAt : input.archived ? new Date() : null;
    const [row] = await tx
      .update(serviceCategories)
      .set({ name, sortOrder, archivedAt })
      .where(eq(serviceCategories.id, id))
      .returning();
    await audit.record(tx, {
      actor,
      entity: "service_category",
      entityId: id,
      action: "service_category.updated",
      before: { name: before.name, sortOrder: before.sortOrder, archivedAt: before.archivedAt },
      after: { name: row.name, sortOrder: row.sortOrder, archivedAt: row.archivedAt },
    });
    return { id: row.id, name: row.name, sortOrder: row.sortOrder, archived: row.archivedAt !== null };
  });
}

export async function listServices(actor: Actor, input: Partial<Record<string, unknown>> = {}): Promise<{ rows: ServiceDTO[]; total: number }> {
  if (!actor.permissions.has("quotation.view") && !actor.permissions.has("quotation.manage_services") && !actor.permissions.has("quotation.create")) {
    throw new DomainError("FORBIDDEN", "You do not have access to the service catalogue.");
  }
  const f = listServicesSchema.parse(input);
  const conds: SQL[] = [eq(services.companyId, actor.companyId)];
  if (!f.includeArchived) conds.push(isNull(services.archivedAt));
  if (f.categoryId) conds.push(eq(services.categoryId, f.categoryId));
  if (f.status) conds.push(eq(services.status, f.status));
  if (f.search) {
    const p = `%${escapeLike(f.search)}%`;
    conds.push(or(ilike(services.name, p), ilike(services.serviceCode, p), ilike(services.shortDescription, p))!);
  }
  const where = and(...conds);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        s: services,
        categoryName: serviceCategories.name,
      })
      .from(services)
      .leftJoin(serviceCategories, and(eq(serviceCategories.id, services.categoryId), eq(serviceCategories.companyId, services.companyId)))
      .where(where)
      .orderBy(asc(services.name), asc(services.id))
      .limit(f.pageSize)
      .offset((f.page - 1) * f.pageSize),
    db.select({ total: count() }).from(services).where(where),
  ]);
  return {
    rows: rows.map(({ s, categoryName }) => ({
      id: s.id,
      categoryId: s.categoryId,
      categoryName: categoryName ?? null,
      serviceCode: s.serviceCode,
      name: s.name,
      shortDescription: s.shortDescription,
      fullDescription: s.fullDescription,
      pricingType: s.pricingType,
      defaultPrice: s.defaultPrice,
      currency: s.currency,
      defaultDiscountType: s.defaultDiscountType,
      defaultDiscountValue: s.defaultDiscountValue,
      defaultTaxRate: s.defaultTaxRate,
      defaultDuration: s.defaultDuration,
      scopeSummary: s.scopeSummary,
      deliverables: s.deliverables,
      inclusions: s.inclusions,
      exclusions: s.exclusions,
      commercialTerms: s.commercialTerms,
      templateId: s.templateId,
      status: s.status,
      archived: s.archivedAt !== null,
    })),
    total,
  };
}

export async function getService(actor: Actor, id: string): Promise<ServiceDTO> {
  if (!actor.permissions.has("quotation.view") && !actor.permissions.has("quotation.manage_services") && !actor.permissions.has("quotation.create")) {
    throw new DomainError("FORBIDDEN", "You do not have access to the service catalogue.");
  }
  const [row] = await db
    .select({ s: services, categoryName: serviceCategories.name })
    .from(services)
    .leftJoin(serviceCategories, and(eq(serviceCategories.id, services.categoryId), eq(serviceCategories.companyId, services.companyId)))
    .where(and(eq(services.id, id), eq(services.companyId, actor.companyId)))
    .limit(1);
  if (!row) throw new DomainError("NOT_FOUND", "Service not found");
  const { s, categoryName } = row;
  return {
    id: s.id,
    categoryId: s.categoryId,
    categoryName: categoryName ?? null,
    serviceCode: s.serviceCode,
    name: s.name,
    shortDescription: s.shortDescription,
    fullDescription: s.fullDescription,
    pricingType: s.pricingType,
    defaultPrice: s.defaultPrice,
    currency: s.currency,
    defaultDiscountType: s.defaultDiscountType,
    defaultDiscountValue: s.defaultDiscountValue,
    defaultTaxRate: s.defaultTaxRate,
    defaultDuration: s.defaultDuration,
    scopeSummary: s.scopeSummary,
    deliverables: s.deliverables,
    inclusions: s.inclusions,
    exclusions: s.exclusions,
    commercialTerms: s.commercialTerms,
    templateId: s.templateId,
    status: s.status,
    archived: s.archivedAt !== null,
  };
}

export async function createService(actor: Actor, input: CreateServiceInput): Promise<ServiceDTO> {
  requirePermission(actor, "quotation.manage_services");
  const data = createServiceSchema.parse(input);
  return withTransaction(async (tx) => {
    if (data.categoryId) {
      const [cat] = await tx
        .select({ id: serviceCategories.id })
        .from(serviceCategories)
        .where(and(eq(serviceCategories.id, data.categoryId), eq(serviceCategories.companyId, actor.companyId)))
        .limit(1);
      if (!cat) throw new DomainError("NOT_FOUND", "Service category not found");
    }
    if (data.templateId) {
      const [tpl] = await tx
        .select({ id: quotationTemplates.id })
        .from(quotationTemplates)
        .where(and(eq(quotationTemplates.id, data.templateId), eq(quotationTemplates.companyId, actor.companyId)))
        .limit(1);
      if (!tpl) throw new DomainError("NOT_FOUND", "Quotation template not found");
    }
    const [dupName] = await tx
      .select({ id: services.id })
      .from(services)
      .where(
        and(
          eq(services.companyId, actor.companyId),
          isNull(services.archivedAt),
          sql`lower(btrim(${services.name})) = lower(btrim(${data.name}))`,
        ),
      )
      .limit(1);
    if (dupName) throw new DomainError("CONFLICT", "An active service with this name already exists.");

    const serviceCode = (data.serviceCode ?? (await nextServiceCode(tx, actor.companyId))).toUpperCase();
    const [dupCode] = await tx
      .select({ id: services.id })
      .from(services)
      .where(and(eq(services.companyId, actor.companyId), eq(services.serviceCode, serviceCode)))
      .limit(1);
    if (dupCode) throw new DomainError("CONFLICT", "A service with this code already exists.");

    const [row] = await tx
      .insert(services)
      .values({
        companyId: actor.companyId,
        categoryId: data.categoryId,
        serviceCode,
        name: data.name,
        shortDescription: data.shortDescription,
        fullDescription: data.fullDescription,
        pricingType: data.pricingType,
        defaultPrice: data.defaultPrice,
        currency: data.currency,
        defaultDiscountType: data.defaultDiscountType,
        defaultDiscountValue: data.defaultDiscountValue,
        defaultTaxRate: data.defaultTaxRate,
        defaultDuration: data.defaultDuration,
        scopeSummary: data.scopeSummary,
        deliverables: data.deliverables,
        inclusions: data.inclusions,
        exclusions: data.exclusions,
        commercialTerms: data.commercialTerms,
        templateId: data.templateId,
      })
      .returning();
    await audit.record(tx, { actor, entity: "service", entityId: row.id, action: "service.created", after: row });
    return {
      ...row,
      categoryName: null,
      archived: false,
    };
  });
}

export async function updateService(actor: Actor, id: string, input: UpdateServiceInput): Promise<ServiceDTO> {
  requirePermission(actor, "quotation.manage_services");
  const data = updateServiceSchema.parse(input);
  await withTransaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(services)
      .where(and(eq(services.id, id), eq(services.companyId, actor.companyId)))
      .limit(1);
    if (!before) throw new DomainError("NOT_FOUND", "Service not found");

    if (data.name !== undefined) {
      const [dup] = await tx
        .select({ id: services.id })
        .from(services)
        .where(
          and(
            eq(services.companyId, actor.companyId),
            isNull(services.archivedAt),
            ne(services.id, id),
            sql`lower(btrim(${services.name})) = lower(btrim(${data.name}))`,
          ),
        )
        .limit(1);
      if (dup) throw new DomainError("CONFLICT", "An active service with this name already exists.");
    }
    const patch: Record<string, unknown> = Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));
    if (data.status === "Archived" && !before.archivedAt) patch.archivedAt = new Date();
    if (data.status === "Active" && before.archivedAt) patch.archivedAt = null;

    const [after] = await tx
      .update(services)
      .set(patch)
      .where(and(eq(services.id, id), eq(services.companyId, actor.companyId)))
      .returning();
    await audit.record(tx, { actor, entity: "service", entityId: id, action: "service.updated", before, after });
  });
  return getService(actor, id);
}

export async function archiveService(actor: Actor, id: string): Promise<ServiceDTO> {
  return updateService(actor, id, { status: "Archived" });
}

export async function restoreService(actor: Actor, id: string): Promise<ServiceDTO> {
  return updateService(actor, id, { status: "Active" });
}
