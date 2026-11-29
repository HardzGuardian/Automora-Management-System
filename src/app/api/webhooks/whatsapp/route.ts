import { env } from "@/lib/env";
import { verifyWhatsAppWebhookSignature } from "@/lib/whatsapp/client";
import { updateWhatsAppWebhookStatus } from "@/modules/quotations";

export const runtime = "nodejs";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && env.WHATSAPP_VERIFY_TOKEN && token === env.WHATSAPP_VERIFY_TOKEN && challenge) {
    return new Response(challenge, { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();
  if (env.WHATSAPP_APP_SECRET) {
    const sig = request.headers.get("x-hub-signature-256");
    if (!verifyWhatsAppWebhookSignature(rawBody, sig)) {
      return new Response("Invalid signature", { status: 401 });
    }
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
            await updateWhatsAppWebhookStatus(st.id, st.status, errMsg);
          }
        }
      }
    }
    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }
}
