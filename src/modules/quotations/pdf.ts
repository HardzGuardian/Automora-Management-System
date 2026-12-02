import "server-only";
import { existsSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import type { Tx } from "@/db";
import { db } from "@/db";
import { files, quotationVersions } from "@/db/schema";
import { env } from "@/lib/env";
import { can } from "@/lib/permissions";
import { getObject, newStorageKey, putObject } from "@/lib/storage";
import type { FileAccessChecker } from "@/modules/files";
import { renderHtmlFallbackPdf } from "./pdf-fallback";

const SYSTEM_BROWSER_PATHS = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
];

function findBrowserExecutable(): string | undefined {
  if (env.CHROMIUM_EXECUTABLE_PATH && existsSync(env.CHROMIUM_EXECUTABLE_PATH)) {
    return env.CHROMIUM_EXECUTABLE_PATH;
  }
  return SYSTEM_BROWSER_PATHS.find((p) => existsSync(p));
}

/**
 * Renders the exact rendered HTML quotation document to a print-ready A4 PDF buffer via headless Chromium
 * when available, falling back to a pure-JS @react-pdf/renderer document so PDF downloads never break.
 */
export async function renderHtmlToPdfBuffer(html: string): Promise<Buffer> {
  try {
    const { chromium } = await import("@playwright/test");
    const defaultExe = chromium.executablePath();
    const executablePath = existsSync(defaultExe) ? defaultExe : findBrowserExecutable();
    if (!executablePath) return await renderHtmlFallbackPdf(html);
    const browser = await chromium.launch({
      headless: true,
      executablePath,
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
  } catch {
    return renderHtmlFallbackPdf(html);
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
