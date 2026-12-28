import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadActor } from "@/lib/auth/load-actor";
import { createEmployee } from "@/modules/employees";
import { createCompany, createUser, grantPermissions } from "@/test/factories";
import { createEmployeePaymentRecord, listEmployeePaymentRecords } from "./service";

describe("internship stipends", () => {
  it("records a stipend for an intern and rejects it for a regular employee", async () => {
    const company = await createCompany();
    const user = await createUser(company.id);
    await grantPermissions(company.id, user.id, ["employees.create", "finance.employee_payments.manage", "finance.employee_payments.read"], `Payroll ${randomUUID().slice(0, 6)}`);
    const actor = await loadActor(user.id);
    const intern = await createEmployee(actor, { fullName: "Intern", workEmail: `intern-${randomUUID()}@test.local`, employmentType: "Internship", joiningDate: "2026-06-01", internshipEndDate: "2026-08-31" });
    const employee = await createEmployee(actor, { fullName: "Employee", workEmail: `employee-${randomUUID()}@test.local` });
    const stipend = await createEmployeePaymentRecord(actor, { employeeId: intern.id, paymentType: "internship_stipend", grossAmount: "12000.00" });
    expect(stipend).toMatchObject({ paymentType: "internship_stipend", netAmount: "12000.00", paidAmount: "0.00" });
    expect((await listEmployeePaymentRecords(actor, { employeeId: intern.id })).map((r) => r.id)).toEqual([stipend.id]);
    await expect(createEmployeePaymentRecord(actor, { employeeId: employee.id, paymentType: "internship_stipend", grossAmount: "12000.00" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});
