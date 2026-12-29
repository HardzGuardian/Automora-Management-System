import { test, expect } from "@playwright/test";
import { login, ADMIN, EMPLOYEE, expectNoPageOverflow } from "./helpers";

test("employee posts a work report and file, admin reviews both", async ({ page, browser }) => {
  await login(page, EMPLOYEE);
  await page.getByRole("link", {name:"Calendar", exact:true}).click();
  const task = page.getByLabel("Task for update");
  await expect(task).toBeVisible();
  await expect(task).not.toContainText("Set up hosting");
  await task.selectOption({index:1});
  await page.getByLabel("Work report or comment").fill("Completed browser review");
  await page.locator("input[type=file]").setInputFiles({name:"report.txt",mimeType:"text/plain",buffer:Buffer.from("Report")});
  await page.getByRole("button",{name:"Post update",exact:true}).click();
  await expect(page.getByText("Completed browser review", {exact:true})).toBeVisible();
  await expect(page.getByRole("link",{name:"report.txt"})).toBeVisible();
  const admin = await browser.newPage({baseURL: new URL(page.url()).origin});
  await login(admin,ADMIN);
  await admin.goto("/calendar");
  await expect(admin.getByText("Completed browser review")).toBeVisible();
  await expect(admin.getByRole("link",{name:"report.txt"})).toBeVisible();
  await admin.close();
});

test("task selection shows only relevant actions, delete is recoverable", async ({page})=>{
  await login(page,ADMIN);
  await page.goto("/tasks");
  const row = page.getByRole("row",{name:/Design homepage/}).first();
  await row.getByRole("checkbox").check();
  const bar = page.getByRole("form",{name:"Bulk actions"});
  await expect(bar.getByLabel("New status")).toHaveCount(0);
  await bar.getByLabel("Bulk action").selectOption("status");
  await expect(bar.getByLabel("New status")).toHaveValue("");
  await expect(bar.getByLabel("Person to add")).toHaveCount(0);
  await bar.getByRole("button",{name:"Delete"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"Cancel"}).click();
  await row.getByRole("button",{name:"Delete Design homepage"}).click();
  await page.getByRole("dialog").getByRole("button",{name:"Delete task"}).click();
  await expect(page.getByRole("link",{name:"Design homepage",exact:true})).toHaveCount(0);
  await page.goto("/settings/recycle-bin");
  await expect(page.getByRole("row",{name:/Design homepage/})).toBeVisible();
});

test("bulk delete preserves unselected tasks", async ({page})=>{
  await login(page,ADMIN);
  await page.goto("/tasks");
  const bar = page.getByRole("form",{name:"Bulk actions"});
  for (const title of ["Fix login bug","Write launch plan"]) {
    await page.getByLabel("Select "+title,{exact:true}).check();
  }
  await expect(bar.getByText("2 selected", {exact:true})).toBeVisible();
  await bar.getByRole("button",{name:"Delete"}).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Delete 2 selected tasks?");
  await dialog.getByRole("button",{name:"Delete tasks"}).click();
  for (const title of ["Fix login bug","Write launch plan"]) {
    await expect(page.getByRole("link",{name:title,exact:true})).toHaveCount(0);
  }
  await expect(page.getByRole("link",{name:"Set up hosting",exact:true})).toBeVisible();
});

test("employee edit offers a confirmed delete after suspend", async ({page})=>{
  await login(page, ADMIN);
  await page.goto("/employees");
  await page.getByRole("link",{name:"Edit Ravi Employee"}).click();
  const controls = page.getByRole("region",{name:"Account status"});
  await expect(controls.getByRole("button")).toHaveText(["Deactivate","Suspend","Delete"]);
  await controls.getByRole("button",{name:"Delete"}).click();
  await page.getByRole("dialog",{name:/Delete Ravi Employee/}).getByRole("button",{name:"Cancel"}).click();
  await expect(controls).toBeVisible();
});

test("employee reasons appear only for the selected action", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/employees");
  await page.getByRole("link", { name: "Ravi Employee", exact: true }).click();
  const status = page.getByRole("region", { name: "Account status" });
  await page.setViewportSize({ width: 375, height: 800 });
  const tabs = page.getByRole("navigation", { name: "Work view" });
  await expect(tabs).toBeVisible();
  await expectNoPageOverflow(page);
  await tabs.getByRole("link", { name: "Activity" }).click();
  await expect(page).toHaveURL(/tab=activity/);
  await expectNoPageOverflow(page);
  await expect(status.getByRole("button")).toHaveText(["Deactivate", "Suspend", "Delete"]);
  const reason = page.getByRole("textbox", { name: /Reason/ });
  for (const name of ["Deactivate", "Suspend", "Deactivate"]) {
    await expect(reason).toHaveCount(0);
    await status.getByRole("button", { name }).click();
    await expect(reason).toHaveValue("");
    await reason.fill("Do not retain this draft");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  }
});
