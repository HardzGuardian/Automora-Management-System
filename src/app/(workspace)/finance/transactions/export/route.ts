import { NextRequest } from "next/server";
import { getActor } from "@/lib/auth/actor";
import { exportAccountTransactionsCsv } from "@/modules/finance";

export async function GET(req: NextRequest) {
  try {
    const actor = await getActor();
    const sp = req.nextUrl.searchParams;
    const csv = await exportAccountTransactionsCsv(actor, {
      dateFrom: sp.get("dateFrom") || undefined,
      dateTo: sp.get("dateTo") || undefined,
      accountId: sp.get("accountId") || undefined,
      direction: (sp.get("direction") as "inflow" | "outflow" | null) || undefined,
      category: (sp.get("category") as never) || undefined,
      status: (sp.get("status") as "posted" | "reversed" | null) || undefined,
      reconciled: (sp.get("reconciled") as "all" | "reconciled" | "unreconciled" | null) || "all",
      search: sp.get("search") || undefined,
    });
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="transactions-register.csv"`,
      },
    });
  } catch (error) {
    const status = typeof error === "object" && error && "code" in error && (error as { code: string }).code === "FORBIDDEN" ? 403 : 400;
    return new Response("Could not export transactions.", { status });
  }
}
