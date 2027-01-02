import { z } from "zod";
import { savedWhatsApp } from "@/modules/settings";
import { env } from "@/lib/env";
import { verifyWhatsAppWebhookSignature } from "@/lib/whatsapp/client";
import { updateWhatsAppWebhookStatus } from "@/modules/quotations";

export const runtime = "nodejs";

async function webhook(request: Request) {
  const company = new URL(request.url).searchParams.get("company");
  if (company === null) return { companyId: undefined, appSecret: env.WHATSAPP_APP_SECRET, verifyToken: env.WHATSAPP_VERIFY_TOKEN };
  if (!z.string().uuid().safeParse(company).success) return null;
  const config = await savedWhatsApp(company).catch(() => null);
  return config ? { companyId: company, appSecret: config.appSecret, verifyToken: config.verifyToken } : null;
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const config = await webhook(request);
  if (mode === "subscribe" && config?.verifyToken && token === config.verifyToken && challenge) {
    return new Response(challenge, { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const config = await webhook(request);
  if (!config?.appSecret || !verifyWhatsAppWebhookSignature(rawBody, request.headers.get("x-hub-signature-256"), config.appSecret)) {
    return new Response("Invalid signature", { status: 401 });
  }

  try {
    const payload = JSON.parse(rawBody) as {
      entry?: Array<{
        changes?: Array<{
          value?: {
            statuses?: Array<{
              id?: string;
              status?: string;
              errors?: Array<{ title?: string; message?: string }>;
            }>;
          };
        }>;
      }>;
    };
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const st of change.value?.statuses ?? []) {
          if (!st.id || !st.status) continue;
          if (st.status === "sent" || st.status === "delivered" || st.status === "read" || st.status === "failed") {
            const errMsg = st.errors?.[0]?.message ?? st.errors?.[0]?.title ?? null;
            await updateWhatsAppWebhookStatus(st.id, st.status, errMsg, config.companyId);
          }
        }
      }
    }
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }
}
