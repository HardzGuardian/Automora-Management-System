import { chromium, expect, test } from "@playwright/test";
import { ADMIN, EMPLOYEE, login } from "./helpers";

test("live assignment reaches an open employee calendar without a reload", async ({ page: admin, baseURL }) => {
  const browser = await chromium.launch();
  try {
    const employee = await browser.newPage({ baseURL });
    await Promise.all([login(admin, ADMIN), login(employee, EMPLOYEE)]);
    await employee.goto("/calendar", { waitUntil: "networkidle" });
    const draft = employee.getByLabel("Work report or comment");
    await draft.fill("Unsubmitted draft");
    const origin = await employee.evaluate(() => performance.timeOrigin);
    const title = "Live assignment " + Date.now();
    const link = employee.getByRole("link", { name: new RegExp(title) }).first();
    await expect(link).toHaveCount(0);
    await admin.getByRole("button", { name: "New task" }).click();
    const panel = admin.getByRole("dialog");
    await panel.getByLabel("Task title").fill(title);
    await panel.getByLabel(/Ravi Employee/).check();
    const start = Date.now();
    await panel.getByRole("button", { name: "Create task" }).click();
    await expect(panel.getByText("Task created")).toBeVisible();
    await expect(link).toBeVisible({ timeout: 15000 });
    console.log("Assignment visible after", Date.now() - start, "ms");
    expect(await employee.evaluate(() => performance.timeOrigin)).toBe(origin);
    await expect(draft).toHaveValue("Unsubmitted draft");
    await link.click();
    await expect(employee.getByRole("heading", { name: title })).toBeVisible();
  } finally {
    await browser.close();
  }
});

test("email settings are admin only and reject invalid credentials", async ({ page, browser, baseURL }) => {
  await login(page, ADMIN);
  await page.goto("/settings/integrations");
  await expect(page.getByRole("heading", { name: "Email providers" })).toBeVisible();
  const provider = page.locator('select[name="provider"]');
  for (const name of ["resend", "sendgrid", "gmail"]) await provider.selectOption(name);
  await page.getByLabel("Sender email").fill("test@example.com");
  await page.locator('input[name="secret"]').fill("short");
  await page.getByRole("button", { name: "Verify and save" }).click();
  await expect(page.getByText(/Enter a valid email address/)).toBeVisible();
  await expect(page.getByText("Using server default")).toBeVisible();
  const employee = await browser.newPage({ baseURL });
  await login(employee, EMPLOYEE);
  await employee.goto("/settings/integrations");
  await expect(employee.getByText(/404|not found|doesn.t exist|couldn.t find/i).first()).toBeVisible();
  await expect(employee.locator('input[name="secret"]')).toHaveCount(0);
  await employee.close();
});
