import { isCronAuthorized } from "@/lib/cron/auth";
import { logger } from "@/lib/logger";
import { runMonitoredJob } from "@/modules/monitoring";
import { processPendingNotificationEmails } from "@/modules/notifications";

export const runtime = "nodejs";
export const maxDuration = 300;

async function handle(request: Request): Promise<Response> {
  if (!isCronAuthorized(request)) return new Response("Unauthorized", { status: 401, headers: { "Cache-Control": "no-store" } });
  const result = await runMonitoredJob("notification-email", () => processPendingNotificationEmails());
  if (result.failures.length > 0) logger.error("notification email failures", { count: result.failures.length });
  return Response.json(result, { status: result.failures.length > 0 ? 207 : 200, headers: { "Cache-Control": "no-store" } });
}

export const GET = handle;
export const POST = handle;
