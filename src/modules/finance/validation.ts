import { createHash } from "node:crypto";
import type { ZodType } from "zod";
import { z } from "zod";
import type { Actor } from "@/lib/auth/actor";
import { DomainError } from "@/lib/errors";
import { add, fromMinor, sub, toMinor } from "@/lib/money";
import { can, type PermissionKey } from "@/lib/permissions";

export const paymentMethodSchema = z.enum(["bank_transfer", "upi", "cash", "card", "other"]);
export type FinancePaymentMethod = z.infer<typeof paymentMethodSchema>;

export const positiveAmountSchema = z
  .string()
  .trim()
  .max(128)
  .regex(/^\d+(?:\.\d{1,2})?$/, "Enter a valid positive amount.")
  .refine((value) => {
    const whole = value.split(".")[0]?.replace(/^0+/, "") || "0";
    return whole.length <= 12;
  }, "Amount must fit NUMERIC(14,2).")
  .refine((value) => /[1-9]/.test(value), "Amount must be positive.");

export const nonNegativeAmountSchema = z
  .string()
  .trim()
  .max(128)
  .regex(/^\d+(?:\.\d{1,2})?$/, "Enter a valid non-negative amount.")
  .refine((value) => {
    const whole = value.split(".")[0]?.replace(/^0+/, "") || "0";
    return whole.length <= 12;
  }, "Amount must fit NUMERIC(14,2).");

export const signedAmountSchema = z
  .string()
  .trim()
  .max(128)
  .regex(/^-?\d+(?:\.\d{1,2})?$/, "Enter a valid amount.")
  .refine((value) => {
    const whole = value.replace(/^-/, "").split(".")[0]?.replace(/^0+/, "") || "0";
    return whole.length <= 12;
  }, "Amount must fit NUMERIC(14,2).");

export const businessDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format.")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Enter a valid calendar date.");

export function parseFinanceInput<T>(schema: ZodType<T>, input: unknown, label = "Finance"): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new DomainError("VALIDATION", `${label} input is invalid.`, parsed.error.flatten());
  }
  return parsed.data;
}

export function stableRequestHash(operation: string, payload: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify({ operation, payload }))
    .digest("hex");
}

export function parseSignedMinor(amount: string): number {
  const trimmed = amount.trim();
  if (trimmed.startsWith("-")) return -toMinor(trimmed.slice(1));
  return toMinor(trimmed);
}

export function formatSignedMoney(amount: string): string {
  return fromMinor(parseSignedMinor(amount));
}

export function addMoneyStr(left: string, right: string): string {
  return fromMinor(add(parseSignedMinor(left), parseSignedMinor(right)));
}

export function subMoneyStr(left: string, right: string): string {
  return fromMinor(sub(parseSignedMinor(left), parseSignedMinor(right)));
}

export function requireAnyPermission(actor: Actor, keys: readonly PermissionKey[]): void {
  if (!keys.some((k) => can(actor, k))) {
    throw new DomainError("FORBIDDEN", "You do not have permission to perform this action.");
  }
}
