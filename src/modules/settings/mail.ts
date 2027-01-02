import "server-only";
import { and, eq } from "drizzle-orm";
import { withTransaction } from "@/db";
import { companySettings } from "@/db/schema";
import { audit } from "@/modules/audit";
import { seal, providerKey } from "@/lib/email/provider";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";

export async function storeProvider(actor: Actor, config: Parameters<typeof seal>[1] | null) {
  if (!actor.roles.includes("Super Admin")) throw new DomainError("FORBIDDEN", "Administrator access required");
  const companyId = actor.companyId;
  await withTransaction(async tx => {
    if (config) {
      const settingValueJson = seal(companyId, config);
      await tx.insert(companySettings).values({ companyId, settingKey: providerKey, settingValueJson })
        .onConflictDoUpdate({ target: [companySettings.companyId, companySettings.settingKey], set: { settingValueJson, updatedAt: new Date() } });
    } else {
      await tx.delete(companySettings).where(and(eq(companySettings.companyId, companyId), eq(companySettings.settingKey, providerKey)));
    }
    await audit.record(tx, { actor, entity: "company", entityId: companyId, action: "settings.email_changed",
      after: { provider: config?.provider ?? "default" } });
  });
}
