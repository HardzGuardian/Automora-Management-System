import { expect, test } from "@playwright/test";
import { ADMIN, login } from "./helpers";

test("dashboard task totals open matching task lists", async ({ page }) => {
  await login(page, ADMIN);
  for (const [label, matching, excluded] of [
    ["Due in next 7 days", "Design homepage", "Fix login bug"],
    ["Open tasks", "Design homepage", "Set up hosting"],
    ["Completed", "Set up hosting", "Design homepage"],
  ]) {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: new RegExp("^" + label) }).click();
    await expect(page.getByRole("row", { name: new RegExp(matching) })).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(excluded) })).toHaveCount(0);
  }
});

test("project name opens details and saving returns to projects", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/projects");
  await page.getByRole("link", { name: "Northwind Website", exact: true }).click();
  await page.getByRole("link", { name: "Edit project" }).click();
  await page.getByLabel("Description").fill("Browser verification");
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page).toHaveURL(/\/projects$/);
});

test("task panel creates a shared task with a document", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/tasks");
  await page.getByRole("main").getByRole("button", { name: "New task" }).click();
  const panel = page.getByRole("dialog");
  await panel.getByLabel("Task title").fill("Shared presentation review");
  await panel.getByLabel(/Ravi Employee/).check();
  await panel.getByLabel(/Asha Admin/).check();
  await panel.locator("input[type=file]").setInputFiles({
    name: "review.txt", mimeType: "text/plain", buffer: Buffer.from("Please review"),
  });
  await panel.getByRole("button", { name: "Create task" }).click();
  await expect(panel.getByText("Task created")).toBeVisible();
  await panel.getByRole("button", { name: "Done" }).click();
  await page.getByRole("row", { name: /Shared presentation review/ }).getByRole("link", { name: /Edit assignees/ }).click();
  await expect(page.getByText("review.txt", { exact: true }).first()).toBeVisible();
});
