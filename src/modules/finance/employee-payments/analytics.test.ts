import { describe, expect, it } from "vitest";
import { summarizeEmployeePayments } from "./analytics";

describe("employee payment analytics", () => {
  it("separates salary and stipend from other payments, and excludes cancelled records", () => {
    const row = (paymentType: "monthly_salary" | "internship_stipend" | "bonus", status: "approved" | "paid" | "cancelled", netAmount: string, paidAmount: string, remainingAmount: string, currency = "INR") => ({ paymentType, status, netAmount, paidAmount, remainingAmount, currency });
    expect(summarizeEmployeePayments([
      row("monthly_salary", "paid", "50000.00", "50000.00", "0.00"),
      row("internship_stipend", "approved", "12000.00", "5000.00", "7000.00"),
      row("bonus", "approved", "1000.00", "0.00", "1000.00"),
      row("monthly_salary", "cancelled", "8000.00", "0.00", "8000.00"),
      row("monthly_salary", "paid", "100.00", "100.00", "0.00", "USD"),
    ])).toEqual([
      { currency: "INR", salaryScheduled: "62000.00", salaryPaid: "55000.00", salaryUnpaid: "7000.00", otherPaid: "0.00", otherUnpaid: "1000.00", salaryRecords: 2, salaryUnpaidRecords: 1 },
      { currency: "USD", salaryScheduled: "100.00", salaryPaid: "100.00", salaryUnpaid: "0.00", otherPaid: "0.00", otherUnpaid: "0.00", salaryRecords: 1, salaryUnpaidRecords: 0 },
    ]);
  });
});
