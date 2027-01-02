import "server-only";
import { sealSecret, openSecret } from "@/lib/integration-secret";
import { and, eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { z } from "zod";
import { db } from "@/db";
import { companySettings } from "@/db/schema";

export const providerKey = "mail.provider.v1";
export const providerSchema = z.object({
  provider: z.enum(["gmail", "resend", "sendgrid"]),
  from: z.string().trim().email().max(254),
  secret: z.string().trim().min(8).max(512),
});
type Config = z.infer<typeof providerSchema>;

export function mailTransport(config: Config) {
  const [host, user] = {
    gmail: ["smtp.gmail.com", config.from],
    resend: ["smtp.resend.com", "resend"],
    sendgrid: ["smtp.sendgrid.net", "apikey"],
  }[config.provider];
  return nodemailer.createTransport({
    host, port: 465, secure: true, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000,
    auth: { user, pass: config.provider === "gmail" ? config.secret.replace(/\s/g, "") : config.secret },
  });
}

export function seal(company: string, value: Config) {
  return sealSecret(company, providerKey, value);
}

export function openProvider(company: string, value: string) {
  return providerSchema.parse(openSecret(company, providerKey, value));
}

export async function readProvider(company: string) {
  const [row] = await db.select({ value: companySettings.settingValueJson }).from(companySettings)
    .where(and(eq(companySettings.companyId, company), eq(companySettings.settingKey, providerKey)));
  return row ? openProvider(company, String(row.value)) : null;
}
