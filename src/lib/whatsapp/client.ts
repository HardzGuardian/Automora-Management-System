import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { DomainError } from "@/lib/errors";

export type WhatsAppSendInput = {
  to: string;
  message: string;
  templateName?: string | null;
  documentUrl?: string;
  documentFilename?: string;
};

export type WhatsAppSendResult = {
  providerMessageId: string;
  status: "sent";
};

export function isWhatsAppConfigured(): boolean {
  return Boolean(env.WHATSAPP_PHONE_NUMBER_ID?.trim() && env.WHATSAPP_ACCESS_TOKEN?.trim());
}

/** Normalizes a phone number to digits-only international format expected by Meta Cloud API. */
function normalizeRecipient(phone: string): string {
  return phone.replace(/[^\d]/g, "");
}

/**
 * Official Meta WhatsApp Cloud API transport.
 * Never simulates delivery: fails explicitly when credentials are missing or Meta rejects the call.
 */
export async function sendWhatsAppMessage(input: WhatsAppSendInput): Promise<WhatsAppSendResult> {
  if (!isWhatsAppConfigured()) {
    throw new DomainError(
      "CONFLICT",
      "WhatsApp Cloud API is not configured. Set WHATSAPP_PHONE_NUMBER_ID and WHATSAPP_ACCESS_TOKEN on the server.",
    );
  }

  const phoneId = env.WHATSAPP_PHONE_NUMBER_ID!.trim();
  const token = env.WHATSAPP_ACCESS_TOKEN!.trim();
  const version = env.WHATSAPP_API_VERSION || "v21.0";
  const endpoint = `https://graph.facebook.com/${encodeURIComponent(version)}/${encodeURIComponent(phoneId)}/messages`;

  const payload = input.templateName
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizeRecipient(input.to),
        type: "template",
        template: {
          name: input.templateName,
          language: { code: "en" },
          components: [
            {
              type: "body",
              parameters: [{ type: "text", text: input.message }],
            },
          ],
        },
      }
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: normalizeRecipient(input.to),
        type: "text",
        text: { preview_url: true, body: input.message },
      };

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const body = (await res.json().catch(() => ({}))) as {
    messages?: Array<{ id?: string }>;
    error?: { message?: string; code?: number };
  };

  if (!res.ok) {
    const reason = body.error?.message ?? `HTTP ${res.status}`;
    throw new DomainError("CONFLICT", `WhatsApp provider rejected the message: ${reason}`);
  }

  const messageId = body.messages?.[0]?.id;
  if (!messageId) {
    throw new DomainError("CONFLICT", "WhatsApp provider did not return a message ID.");
  }

  return { providerMessageId: messageId, status: "sent" };
}

export function verifyWhatsAppWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
  const secret = env.WHATSAPP_APP_SECRET;
  if (!secret || !signatureHeader) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
