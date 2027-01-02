import { requireActorForApi } from "@/lib/auth/api-actor";
import { canUseCalendar } from "@/lib/permissions/calendar";
import { calendarRevision } from "@/modules/tasks";

export async function GET() {
  const auth = await requireActorForApi();
  if (!auth.ok || !canUseCalendar(auth.actor)) return new Response(null, { status: 403 });
  return Response.json(await calendarRevision(auth.actor), { headers: { "Cache-Control": "private, no-store" } });
}
