import { expect, test, type Page } from "@playwright/test";
import { ADMIN, login } from "./helpers";

test.describe.configure({ mode: "serial" });

async function assertNoHorizontalOverflow(page: Page, path: string, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return doc.scrollWidth - doc.clientWidth;
  });
  expect(overflow, `Horizontal overflow on ${path} at ${width}px`).toBeLessThanOrEqual(1);
}

test("complete finance workflows: accounts, transfer, reconciliation, register, receivables, outgoing, partner claims, employee payroll", async ({ page }) => {
  const serverErrors: string[] = [];
  page.on("response", (res) => {
    if (res.status() >= 500) serverErrors.push(`${res.status()} ${res.url()}`);
  });

  await login(page, ADMIN);

  // 1. Accounts: Create two accounts and record an internal transfer
  await page.goto("/finance/accounts");
  await expect(page.getByRole("heading", { name: "Add company account" })).toBeVisible();

  await page.getByLabel("Account name *").fill("E2E Main Bank");
  await page.getByLabel("Opening balance").fill("5000.00");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("E2E Main Bank").first()).toBeVisible();

  await page.getByLabel("Account name *").fill("E2E Cash Box");
  await page.getByLabel("Opening balance").fill("1000.00");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText("E2E Cash Box").first()).toBeVisible();

  await page.getByLabel("Amount *").fill("250.00");
  await page.getByLabel("Reference / UTR").fill("E2E-XFR-1");
  await page.getByRole("button", { name: "Record transfer" }).click();
  await expect(page.getByRole("table").getByText("250.00").first()).toBeVisible();

  // 2. Transaction register auto-filter (no Apply button)
  await page.goto("/finance/transactions");
  await expect(page.getByPlaceholder("Code, description, ref, party…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
  await expect(page.getByRole("table").getByText("E2E Cash Box").first()).toBeVisible();

  // 3. Account detail + Bank Reconciliation CSV import
  await page.goto("/finance/accounts");
  await page.getByRole("link", { name: "E2E Cash Box" }).first().click();
  await page.waitForURL(/\/finance\/accounts\/[0-9a-f-]{36}$/);
  await page.getByRole("button", { name: "Start session" }).click();
  await expect(page.getByRole("heading", { name: "Import statement CSV" })).toBeVisible();

  // 4. Outgoing & Payees
  await page.goto("/finance/outgoing");
  await page.getByLabel("Payee name *").fill("E2E Utility Co");
  await page.getByRole("button", { name: "Create payee" }).click();
  await expect(page.getByRole("table").getByText("E2E Utility Co").first()).toBeVisible();

  // 5. Partner Claims
  await page.goto("/finance/partner-claims");
  await page.getByLabel("Paid to (Vendor / Payee) *").fill("E2E Cab Service");
  await page.getByLabel("Amount *").fill("450.00");
  await page.getByLabel("Description *").fill("Client site visit");
  await page.getByRole("button", { name: "Submit claim" }).click();
  await expect(page.getByRole("table").getByText("E2E Cab Service").first()).toBeVisible();

  // 6. Employee Payments
  await page.goto("/finance/employee-payments");
  await page.getByLabel("Gross amount *").fill("15000.00");
  await page.getByRole("button", { name: "Create payment record" }).click();
  await expect(page.getByRole("table").getByText("15,000.00").first()).toBeVisible();

  // 7. Receivables & Advances + Extended Reports
  await page.goto("/finance/receivables");
  await expect(page.getByText("Client receivables aging")).toBeVisible();

  await page.goto("/finance-reports?tab=monthly-summary");
  await expect(page.getByRole("navigation", { name: "Report tabs" }).getByRole("link", { name: "Account movement" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Report tabs" }).getByRole("link", { name: "Employee payments" })).toBeVisible();

  // 8. Responsive overflow checks at 1280px and 375px
  const routes = [
    "/finance",
    "/finance/transactions",
    "/finance/accounts",
    "/finance/receivables",
    "/finance/outgoing",
    "/finance/partner-claims",
    "/finance/employee-payments",
    "/finance-reports",
  ];
  for (const r of routes) {
    await assertNoHorizontalOverflow(page, r, 1280);
    await assertNoHorizontalOverflow(page, r, 375);
  }

  expect(serverErrors).toEqual([]);
});
