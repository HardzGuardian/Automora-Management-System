import { requireActorForApi } from "@/lib/auth/api-actor";
import { DomainError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isUuid } from "@/lib/pagination";
import { getOrGenerateVersionPdf } from "@/modules/quotations";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const auth = await requireActorForApi();
  if (!auth.ok) return Response.json({ error: { code: "UNAUTHENTICATED", message: "Sign in to view this quotation." } }, { status: 401 });

  const { id } = await context.params;
  if (!isUuid(id)) return Response.json({ error: { code: "NOT_FOUND", message: "Quotation not found." } }, { status: 404 });

  try {
    const { pdfBytes, filename } = await getOrGenerateVersionPdf(auth.actor, id);
    return new Response(new Uint8Array(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof DomainError) {
      const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 409;
      return Response.json({ error: { code: err.code, message: err.message } }, { status });
    }
    logger.error("quotation pdf failed", { quotationId: id, err });
    return Response.json({ error: { code: "INTERNAL", message: "Unable to generate quotation PDF." } }, { status: 500 });
  }
}
