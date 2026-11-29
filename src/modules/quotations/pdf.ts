import "server-only";
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { db } from "@/db";
import { files, quotationVersions } from "@/db/schema";
import { env } from "@/lib/env";
import { DomainError } from "@/lib/errors";
import { can } from "@/lib/permissions";
import { getObject, newStorageKey, putObject } from "@/lib/storage";
import type { FileAccessChecker } from "@/modules/files";

/**
 * Renders the exact rendered HTML quotation document to a print-ready A4 PDF buffer via headless Chromium.
 * This guarantees Preview and PDF share one rendering path.
 */
export async function renderHtmlToPdfBuffer(html: string): Promise<Buffer> {
  try {
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch({
      headless: true,
      ...(env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: env.CHROMIUM_EXECUTABLE_PATH } : {}),
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: "load" });
      const bytes = await page.pdf({
        format: "A4",
        printBackground: true,
        margin: { top: "12mm", right: "12mm", bottom: "14mm", left: "12mm" },
      });
      return Buffer.from(bytes);
    } finally {
      await browser.close();
    }
  } catch (err) {
    throw new DomainError(
      "CONFLICT",
      `Unable to render quotation PDF. Ensure Chromium is installed for Playwright or set CHROMIUM_EXECUTABLE_PATH. (${err instanceof Error ? err.message : "unknown error"})`,
    );
  }
}

export async function storeQuotationPdf(
  tx: Tx,
  input: { companyId: string; uploadedBy: string | null; fileName: string; pdfBytes: Buffer },
): Promise<string> {
  const storageKey = newStorageKey(input.companyId);
  await putObject(storageKey, input.pdfBytes, "application/pdf");
  const [fileRow] = await tx
    .insert(files)
    .values({
      companyId: input.companyId,
      storageKey,
      originalName: input.fileName,
      mimeType: "application/pdf",
      sizeBytes: input.pdfBytes.byteLength,
      uploadedBy: input.uploadedBy,
    })
    .returning({ id: files.id });
  return fileRow.id;
}

export async function loadStoredPdf(storageKey: string): Promise<Buffer> {
  return getObject(storageKey);
}

export async function findStoredFileById(tx: Pick<Tx, "select">, companyId: string, fileId: string) {
  const [row] = await tx
    .select()
    .from(files)
    .where(and(eq(files.id, fileId), eq(files.companyId, companyId)))
    .limit(1);
  return row ?? null;
}

export const canAccessQuotationPdf: FileAccessChecker = async (actor, file) => {
  if (!can(actor, "quotation.view")) return false;
  const [hit] = await db
    .select({ id: quotationVersions.id })
    .from(quotationVersions)
    .where(and(eq(quotationVersions.pdfFileId, file.id), eq(quotationVersions.companyId, file.companyId)))
    .limit(1);
  return Boolean(hit);
};
