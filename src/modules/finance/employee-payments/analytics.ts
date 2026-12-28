import { add, fromMinor, toMinor } from "@/lib/money";
import type { EmployeePaymentRecordDTO } from "./service";

type Payment = Pick<EmployeePaymentRecordDTO, "currency" | "paymentType" | "status" | "netAmount" | "paidAmount" | "remainingAmount">;

export type EmployeePaymentAnalytics = {
  currency: string;
  salaryScheduled: string;
  salaryPaid: string;
  salaryUnpaid: string;
  otherPaid: string;
  otherUnpaid: string;
  salaryRecords: number;
  salaryUnpaidRecords: number;
};

/** A currency is never combined with another currency; cancelled and reversed records do not count. */
export function summarizeEmployeePayments(records: readonly Payment[]): EmployeePaymentAnalytics[] {
  const groups = new Map<string, { salaryScheduled: number; salaryPaid: number; salaryUnpaid: number; otherPaid: number; otherUnpaid: number; salaryRecords: number; salaryUnpaidRecords: number }>();
  for (const r of records) {
    if (r.status === "cancelled" || r.status === "reversed") continue;
    const g = groups.get(r.currency) ?? { salaryScheduled: 0, salaryPaid: 0, salaryUnpaid: 0, otherPaid: 0, otherUnpaid: 0, salaryRecords: 0, salaryUnpaidRecords: 0 };
    const isSalary = r.paymentType === "monthly_salary" || r.paymentType === "internship_stipend";
    if (isSalary) {
      g.salaryScheduled = add(g.salaryScheduled, toMinor(r.netAmount));
      g.salaryPaid = add(g.salaryPaid, toMinor(r.paidAmount));
      g.salaryUnpaid = add(g.salaryUnpaid, toMinor(r.remainingAmount));
      g.salaryRecords++;
      if (toMinor(r.remainingAmount) > 0) g.salaryUnpaidRecords++;
    } else {
      g.otherPaid = add(g.otherPaid, toMinor(r.paidAmount));
      g.otherUnpaid = add(g.otherUnpaid, toMinor(r.remainingAmount));
    }
    groups.set(r.currency, g);
  }
  return [...groups].sort(([a], [b]) => a.localeCompare(b)).map(([currency, g]) => ({
    currency,
    salaryScheduled: fromMinor(g.salaryScheduled),
    salaryPaid: fromMinor(g.salaryPaid),
    salaryUnpaid: fromMinor(g.salaryUnpaid),
    otherPaid: fromMinor(g.otherPaid),
    otherUnpaid: fromMinor(g.otherUnpaid),
    salaryRecords: g.salaryRecords,
    salaryUnpaidRecords: g.salaryUnpaidRecords,
  }));
}
