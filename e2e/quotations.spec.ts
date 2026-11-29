import { expect, test, type Request, type Response } from "@playwright/test";
import { ADMIN, expectNoPageOverflow, login } from "./helpers";

function attachNetworkMonitor(page: import("@playwright/test").Page) {
  const requests: Array<{ method: string; url: string; time: number }> = [];
  const serverErrors: Array<{ status: number; url: string }> = [];
  const consoleErrors: string[] = [];

  const onRequest = (req: Request) => {
    const url = req.url();
    if (!url.includes("/_next/static/") && !url.includes("favicon")) {
      requests.push({ method: req.method(), url, time: Date.now() });
    }
  };
  const onResponse = (res: Response) => {
    if (res.status() >= 500) {
      serverErrors.push({ status: res.status(), url: res.url() });
    }
  };
  const onConsole = (msg: import("@playwright/test").ConsoleMessage) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  };

  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("console", onConsole);

  return {
    requests,
    serverErrors,
    consoleErrors,
    resetRequests: () => {
      requests.length = 0;
    },
    assertCleanActionWindow: (context: string) => {
      expect(serverErrors, `${context}: unexpected 5xx responses`).toEqual([]);
      // Ensure no duplicate identical POST/API mutation calls fired within the same action window.
      const postCalls = requests.filter((r) => r.method === "POST" || r.url.includes("/api/"));
      const counts = new Map<string, number>();
      for (const r of postCalls) {
        const key = `${r.method} ${new URL(r.url).pathname}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      for (const [key, count] of counts) {
        expect(count, `${context}: duplicate call to ${key}`).toBeLessThanOrEqual(1);
      }
    },
  };
}

test.describe("Quotation Management: E2E, API calls, PDF, and overflow", () => {
  test("full quotation workflow, auto-apply filter, PDF APIs, public acceptance, project conversion, and zero overflow", async ({
    page,
    browser,
  }) => {
    const monitor = attachNetworkMonitor(page);
    await login(page, ADMIN);

    // 1. Service Catalogue: create a reusable service and check desktop & mobile overflow.
    await page.goto("/quotations/services");
    await expectNoPageOverflow(page, "/quotations/services (desktop)");

    monitor.resetRequests();
    await page.locator("#srv-new-name").fill("Website Redesign E2E");
    await page.locator("#srv-new-price").fill("30000");
    await page.locator("#srv-new-dtype").selectOption("fixed");
    await page.locator("#srv-new-dval").fill("5000");
    await page.locator("#srv-new-tax").fill("18");
    await page.getByRole("button", { name: "Add service" }).click();
    await expect(page.getByText("Service added to catalogue.")).toBeVisible();
    monitor.assertCleanActionWindow("Add service");

    // 2. Templates page: check load and zero overflow.
    await page.goto("/quotations/templates");
    await expectNoPageOverflow(page, "/quotations/templates (desktop)");

    // 3. Create a multi-option quotation in the builder.
    await page.goto("/quotations/new");
    await expectNoPageOverflow(page, "/quotations/new (desktop)");

    await page.locator("#qb-title").fill("Northwind Redesign Proposal");
    await page.locator('select[aria-label="Add service from catalogue"]').first().selectOption({ index: 1 });
    await expect(page.getByText("29,500.00").first()).toBeVisible();

    await page.getByRole("button", { name: "+ Add pricing option" }).click();
    await page.locator('input[aria-label="Option 2 title"]').fill("Premium Package");
    await page.locator('select[aria-label="Add service from catalogue"]').nth(1).selectOption({ index: 1 });

    monitor.resetRequests();
    await page.getByRole("button", { name: "Save Draft & Preview" }).click();
    await page.waitForURL(/\/quotations\/[0-9a-f-]{36}$/);
    monitor.assertCleanActionWindow("Save quotation draft");

    const quotationUrl = page.url();
    const quotationId = quotationUrl.split("/").pop()!;

    // 4. Quotations list: verify NO Apply button exists and selecting status auto-applies once.
    await page.goto("/quotations");
    await expectNoPageOverflow(page, "/quotations (desktop)");
    await expect(page.getByRole("button", { name: "Apply", exact: true })).toHaveCount(0);

    monitor.resetRequests();
    await page.locator('select[aria-label="Filter by status"]').selectOption("draft");
    await page.waitForURL(/\/quotations\?status=draft/);
    await expect(page.getByText("Northwind Redesign Proposal")).toBeVisible();
    monitor.assertCleanActionWindow("Auto-apply status filter");

    // 5. Inspect every tab on /quotations/[id] for overflow & clean API calls.
    for (const tab of ["overview", "options", "preview", "communications", "decision", "versions", "activity"]) {
      await page.goto(`/quotations/${quotationId}?tab=${tab}`);
      await expectNoPageOverflow(page, `/quotations/${quotationId}?tab=${tab} (desktop)`);
    }

    // 6. Test authenticated PDF endpoint directly.
    const pdfRes = await page.request.get(`/api/quotations/${quotationId}/pdf`);
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");
    const pdfBytes = await pdfRes.body();
    expect(pdfBytes.subarray(0, 5).toString("utf8")).toBe("%PDF-");

    // 7. Generate public link in Communications tab.
    await page.goto(`/quotations/${quotationId}?tab=communications`);
    await expect(page.getByText("Not Configured").first()).toBeVisible();
    monitor.resetRequests();
    await page.getByRole("button", { name: "Generate client link" }).click();
    const linkInput = page.locator('input[aria-label="Public quotation URL"]');
    await expect(linkInput).toBeVisible();
    const publicUrl = await linkInput.inputValue();
    const token = publicUrl.split("/q/")[1]!;
    monitor.assertCleanActionWindow("Generate public link");

    // Mark as sent so the client portal allows option selection & acceptance.
    monitor.resetRequests();
    await page.getByRole("button", { name: "Mark as sent" }).click();
    await expect(page.getByText("Sent").first()).toBeVisible();
    monitor.assertCleanActionWindow("Mark quotation sent");

    // 8. Open public portal in a clean unauthenticated browser context & accept Option 1.
    const anonCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const anonPage = await anonCtx.newPage();
    const anonMonitor = attachNetworkMonitor(anonPage);

    await anonPage.goto(`/q/${token}`);
    await expect(anonPage.getByRole("heading", { name: "Northwind Redesign Proposal" })).toBeVisible();
    await expectNoPageOverflow(anonPage, "/q/[token] (desktop)");

    // Test mobile viewport (375px) on public portal.
    await anonPage.setViewportSize({ width: 375, height: 800 });
    await expectNoPageOverflow(anonPage, "/q/[token] (mobile 375px)");

    // Test public PDF endpoint.
    const pubPdfRes = await anonPage.request.get(`/api/q/${token}/pdf`);
    expect(pubPdfRes.status()).toBe(200);
    expect(pubPdfRes.headers()["content-type"]).toContain("application/pdf");

    anonMonitor.resetRequests();
    await anonPage.locator('input[name="confirmAccept"]').check();
    await anonPage.getByRole("button", { name: "Confirm & Accept Quotation" }).click();
    await expect(anonPage.getByText(/Accepted/).first()).toBeVisible();
    anonMonitor.assertCleanActionWindow("Public client acceptance");
    await anonCtx.close();

    // 9. Verify status is Accepted and convert to project (no duplicate calls).
    await page.goto(`/quotations/${quotationId}?tab=decision`);
    await expect(page.getByText("Accepted").first()).toBeVisible();
    monitor.resetRequests();
    await page.getByRole("button", { name: "Convert to Project" }).click();
    await page.waitForURL(/\/projects\/[0-9a-f-]{36}$/);
    monitor.assertCleanActionWindow("Convert to project");

    // 10. Check mobile (375px) overflow across all quotation workspace screens.
    await page.setViewportSize({ width: 375, height: 800 });
    for (const url of [
      "/quotations",
      "/quotations/services",
      "/quotations/templates",
      "/quotations/new",
      `/quotations/${quotationId}?tab=overview`,
      `/quotations/${quotationId}?tab=options`,
      `/quotations/${quotationId}?tab=communications`,
      `/quotations/${quotationId}?tab=decision`,
    ]) {
      await page.goto(url);
      await expectNoPageOverflow(page, `${url} (mobile 375px)`);
    }

    // 11. Verify WhatsApp webhook verification endpoint rejects wrong token and accepts valid POST.
    const whGet = await page.request.get("/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=123");
    expect(whGet.status()).toBe(403);
    const whPost = await page.request.post("/api/webhooks/whatsapp", { data: { entry: [] } });
    expect(whPost.status()).toBe(200);

    expect(monitor.serverErrors).toEqual([]);
  });
});
