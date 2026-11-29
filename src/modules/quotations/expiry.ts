import "server-only";
import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/db";
import { companies, quotations } from "@/db/schema";
import { todayInTz } from "@/lib/dates";

/**
 * Marks sent/viewed quotations whose `validUntil` has passed in the company's local timezone as `expired`.
 * Safe to run repeatedly from cron or detail reads.
 */
export async function expireOverdueQuotationsForCompany(companyId: string, today: string): Promise<number> {
  const updated = await db
    .update(quotations)
    .set({ status: "expired" })
    .where(
      and(
        eq(quotations.companyId, companyId),
        inArray(quotations.status, ["sent", "viewed"]),
        lt(quotations.validUntil, today),
      ),
    )
    .returning({ id: quotations.id });
  return updated.length;
}

export async function runQuotationExpiry(): Promise<number> {
  const allCompanies = await db.select({ id: companies.id, timezone: companies.timezone }).from(companies);
  let total = 0;
  for (const c of allCompanies) {
    total += await expireOverdueQuotationsForCompany(c.id, todayInTz(c.timezone));
  }
  return total;
}

export async function expireSingleIfPastValidity(companyId: string, quotationId: string): Promise<boolean> {
  const [company] = await db.select({ timezone: companies.timezone }).from(companies).where(eq(companies.id, companyId)).limit(1);
  if (!company) return false;
  const today = todayInTz(company.timezone);
  const updated = await db
    .update(quotations)
    .set({ status: "expired" })
    .where(
      and(
        eq(quotations.id, quotationId),
        eq(quotations.companyId, companyId),
        inArray(quotations.status, ["sent", "viewed"]),
        sql`${quotations.validUntil} < ${today}::date`,
      ),
    )
    .returning({ id: quotations.id });
  return updated.length > 0;
}
