import { DomainError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { getPublicQuotationPdf } from "@/modules/quotations";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await context.params;
  try {
    const { pdfBytes, filename } = await getPublicQuotationPdf(token);
    return new Response(new Uint8Array(pdfBytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "private, no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof DomainError) {
      const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 409;
      return Response.json({ error: { code: err.code, message: err.message } }, { status });
    }
    logger.error("public quotation pdf failed", { err });
    return Response.json({ error: { code: "INTERNAL", message: "Unable to generate quotation PDF." } }, { status: 500 });
  }
}
