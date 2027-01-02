import "server-only";
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import nodemailer from "nodemailer";
import { z } from "zod";
import { db } from "@/db";
import { companySettings } from "@/db/schema";
import { env } from "@/lib/env";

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

function key(company: string) {
  return Buffer.from(hkdfSync("sha256", env.BETTER_AUTH_SECRET, company, providerKey, 32));
}

export function seal(company: string, value: Config) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(company), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function openProvider(company: string, value: string) {
  const data = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key(company), data.subarray(0, 12));
  cipher.setAuthTag(data.subarray(12, 28));
  return providerSchema.parse(JSON.parse(Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString()));
}

export async function readProvider(company: string) {
  const [row] = await db.select({ value: companySettings.settingValueJson }).from(companySettings)
    .where(and(eq(companySettings.companyId, company), eq(companySettings.settingKey, providerKey)));
  return row ? openProvider(company, String(row.value)) : null;
}
