import "server-only";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db, withTransaction } from "@/db";
import { companySettings } from "@/db/schema";
import type { Actor } from "@/lib/auth/actor";
import { env } from "@/lib/env";
import { DomainError } from "@/lib/errors";
import { openSecret, sealSecret } from "@/lib/integration-secret";
import { audit } from "@/modules/audit";

const settingKey = "whatsapp.provider.v1";
const secret = z.string().trim().min(8).max(4096).regex(/^\S+$/);
const schema = z.object({
  phoneId: z.string().trim().regex(/^\d{5,30}$/),
  version: z.string().trim().regex(/^v\d{1,3}\.\d{1,2}$/),
  token: secret,
  appSecret: secret.optional(),
  verifyToken: secret.optional(),
}).refine(c => Boolean(c.appSecret) === Boolean(c.verifyToken));
const where = (id: string) => and(eq(companySettings.companyId, id), eq(companySettings.settingKey, settingKey));

export async function savedWhatsApp(company: string) {
  const [row] = await db.select({ value: companySettings.settingValueJson }).from(companySettings).where(where(company));
  return row ? schema.parse(openSecret(company, settingKey, String(row.value))) : null;
}

export async function whatsAppConfig(company: string) {
  return await savedWhatsApp(company) ?? {
    phoneId: env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "", token: env.WHATSAPP_ACCESS_TOKEN?.trim() ?? "",
    version: env.WHATSAPP_API_VERSION, appSecret: env.WHATSAPP_APP_SECRET, verifyToken: env.WHATSAPP_VERIFY_TOKEN,
  };
}

export async function manageWhatsApp(actor: Actor, input: Record<string, string> | null) {
  if (!actor.roles.includes("Super Admin")) throw new DomainError("FORBIDDEN", "Administrator access required");
  const companyId = actor.companyId;
  let config: z.infer<typeof schema> | undefined;
  if (input) {
    const old = await savedWhatsApp(companyId).catch(() => null);
    const samePhone = old?.phoneId === input.phoneId;
    const parsed = schema.safeParse({
      phoneId: input.phoneId, version: input.version,
      token: input.token || (samePhone ? old?.token : undefined),
      appSecret: input.webhook ? input.appSecret || (samePhone ? old?.appSecret : undefined) : undefined,
      verifyToken: input.webhook ? input.verifyToken || (samePhone ? old?.verifyToken : undefined) : undefined,
    });
    if (!parsed.success || (input.webhook && !parsed.data.appSecret)) return "invalid";
    config = parsed.data;
    const response = await fetch("https://graph.facebook.com/" + config.version + "/" + config.phoneId + "?fields=id", {
      headers: { Authorization: "Bearer " + config.token }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    }).catch(() => null);
    if (!response?.ok || (await response.json().catch(() => null))?.id !== config.phoneId) return "failed";
  }
  await withTransaction(async tx => {
    if (config) {
      const settingValueJson = sealSecret(companyId, settingKey, config);
      await tx.insert(companySettings).values({ companyId, settingKey, settingValueJson })
        .onConflictDoUpdate({ target: [companySettings.companyId, companySettings.settingKey], set: { settingValueJson, updatedAt: new Date() } });
    } else {
      await tx.delete(companySettings).where(where(companyId));
    }
    await audit.record(tx, { actor, entity: "company", entityId: companyId, action: "settings.whatsapp_changed",
      after: { connected: Boolean(config), webhook: Boolean(config?.appSecret) } });
  });
  return config ? "saved" : "removed";
}
