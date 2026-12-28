import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { ControlPanel } from "@/components/ui/odoo";
import { StatusBadge } from "@/components/ui/status-badge";
import { cardClass, inputClass } from "@/components/ui/styles";
import { requireActor } from "@/lib/auth/require-actor";
import { cn } from "@/lib/cn";
import { todayInTz } from "@/lib/dates";
import { can } from "@/lib/permissions";
import { listEmployees } from "@/modules/employees";
import {
  getEmployeeCompensationSummary,
  listEmployeePaymentRecords,
  listFinancialAccounts,
  listOpenSalaryAdvances,
  summarizeEmployeePayments,
} from "@/modules/finance";
import { FinanceActionForm } from "../_components/finance-action-form";
import { FinanceSubnav } from "../_components/finance-subnav";
import { money } from "../../invoices/_components/finance-ui";
import {
  approveEmployeePaymentAction,
  createEmployeePaymentAction,
  disburseEmployeePaymentAction,
  reverseEmployeeDisbursementAction,
} from "./actions";

export const metadata = { title: "Employee Payments · Finance" };

export default async function EmployeePaymentsPage({ searchParams }: { searchParams: Promise<{ employee?: string }> }) {
  const actor = await requireActor();
  if (!can(actor, "finance.employee_payments.read")) notFound();
  const employee = (await searchParams).employee;
  const employeeId = employee && z.string().uuid().safeParse(employee).success ? employee : undefined;

  const today = todayInTz(actor.timezone);
  const [records, summary, openAdvances, employeesList, accounts] = await Promise.all([
    listEmployeePaymentRecords(actor, { employeeId }),
    getEmployeeCompensationSummary(actor, employeeId),
    listOpenSalaryAdvances(actor, employeeId),
    listEmployees(actor, { status: "Active", pageSize: 100 }).then((r) => r.rows).catch(() => []),
    listFinancialAccounts(actor).catch(() => []),
  ]);
  const currency = accounts[0]?.currency ?? "INR";
  const analytics = summarizeEmployeePayments(records);
  const selectedIntern = employeesList.find((e) => e.id === employeeId)?.employmentType === "Internship";

  return (
    <div className="flex flex-col gap-5 min-w-0">
      <ControlPanel
        crumbs={[{ label: "Finance", href: "/finance" }, { label: "Employee payments (Confidential)" }]}
        description="Salaries, salary advances, advance recoveries, bonuses, reimbursements, and allowances. Access restricted by confidential payroll permissions."
      />

      <FinanceSubnav actor={actor} current="employee-payments" />
      {employeeId ? <p className="text-sm"><Link href="/finance/employee-payments" className="font-medium text-primary-ink">Show all employees</Link></p> : null}

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className={cardClass}><div className="text-xs text-muted">Total net scheduled</div><div className="mt-1 text-xl font-semibold tabular-nums">{money(currency, summary.totalNet)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">Total disbursed</div><div className="mt-1 text-xl font-semibold tabular-nums text-success">{money(currency, summary.totalPaid)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">Pending disbursement</div><div className="mt-1 text-xl font-semibold tabular-nums text-warning">{money(currency, summary.totalPending)}</div></div>
        <div className={cardClass}><div className="text-xs text-muted">Open salary advances</div><div className="mt-1 text-xl font-semibold tabular-nums text-primary-ink">{money(currency, summary.totalOpenAdvance)}</div></div>
      </section>
      {analytics.length > 0 ? <section className={cardClass} aria-label="Salary and stipend analytics">
        <h2 className="m-0 text-base font-semibold">Salary and stipend: paid vs not paid</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{analytics.map((a) => <div key={a.currency} className="rounded-md border border-border p-3 text-sm">
          <p className="m-0 font-semibold">{a.currency} · {a.salaryRecords} records</p>
          <dl className="mt-2 grid grid-cols-2 gap-1"><dt className="text-muted">Scheduled</dt><dd className="m-0 text-right tabular-nums">{a.salaryScheduled}</dd><dt className="text-muted">Paid</dt><dd className="m-0 text-right tabular-nums text-success">{a.salaryPaid}</dd><dt className="text-muted">Not paid</dt><dd className="m-0 text-right tabular-nums text-warning">{a.salaryUnpaid}</dd></dl>
          <p className="mb-0 text-xs text-muted">{a.salaryUnpaidRecords} records still have a balance.</p>
        </div>)}</div>
      </section> : null}

      {can(actor, "finance.employee_payments.manage") && employeesList.length > 0 ? (
        <section className={cn(cardClass, "flex flex-col gap-3")}>
          <h2 className="m-0 text-base font-semibold">Create employee compensation record</h2>
          <FinanceActionForm action={createEmployeePaymentAction} submitLabel="Create payment record" successMessage="Employee payment record created.">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Employee *
                <select name="employeeId" required defaultValue={employeeId} className={inputClass}>
                  {employeesList.map((e) => <option key={e.id} value={e.id}>{e.fullName} ({e.employeeCode})</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Payment type *
                <select name="paymentType" defaultValue={selectedIntern ? "internship_stipend" : "monthly_salary"} className={inputClass}>
                  <option value="monthly_salary">Monthly salary</option>
                  <option value="internship_stipend">Internship stipend</option>
                  <option value="salary_advance">Salary advance</option>
                  <option value="bonus">Bonus</option>
                  <option value="incentive">Incentive</option>
                  <option value="reimbursement">Expense reimbursement</option>
                  <option value="allowance">Allowance</option>
                  <option value="freelance_fee">Freelance / Contract payout</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Gross amount *
                <input name="grossAmount" required placeholder="50000.00" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Deductions
                <input name="deductionAmount" defaultValue="0" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Recover salary advance (optional)
                <select name="advancePaymentId" defaultValue="" className={inputClass}>
                  <option value="">No advance recovery</option>
                  {openAdvances.map((a) => (
                    <option key={a.id} value={a.id}>{a.paymentCode} · {a.employeeName} (Open {a.remainingBalance})</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Advance recovery amount
                <input name="advanceRecoveryAmount" defaultValue="0" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Pay period start
                <input type="date" name="payPeriodStart" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Pay period end
                <input type="date" name="payPeriodEnd" className={inputClass} />
              </label>
              <label className="flex flex-col gap-1 text-xs font-medium text-muted">
                Notes
                <input name="notes" placeholder="Optional" className={inputClass} />
              </label>
            </div>
            {can(actor, "finance.employee_payments.approve") ? (
              <label className="flex items-center gap-2 text-xs text-body">
                <input type="checkbox" name="autoApprove" />
                Approve immediately (when second-person rule is off)
              </label>
            ) : null}
          </FinanceActionForm>
        </section>
      ) : null}

      <section aria-label="Employee payment records" tabIndex={0} className="overflow-x-auto rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3">
          <h2 className="m-0 text-base font-semibold">Employee payment records ({records.length})</h2>
        </div>
        {records.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">No employee payment records yet.</p>
        ) : (
          <table className="w-full min-w-[860px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="p-3">Code</th>
                <th className="p-3">Employee</th>
                <th className="p-3">Type</th>
                <th className="p-3 text-right">Gross</th>
                <th className="p-3 text-right">Ded / Adv</th>
                <th className="p-3 text-right">Net</th>
                <th className="p-3 text-right">Remaining</th>
                <th className="p-3">Status</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.id} className="border-t border-border">
                  <td className="p-3 font-mono text-xs">{r.paymentCode}</td>
                  <td className="p-3 font-medium">{r.employeeName}<span className="block text-xs text-muted">{r.employeeCode}</span></td>
                  <td className="p-3 text-xs">{r.paymentType.replace(/_/g, " ")}</td>
                  <td className="p-3 text-right tabular-nums">{money(r.currency, r.grossAmount)}</td>
                  <td className="p-3 text-right text-xs tabular-nums text-muted">{r.deductionAmount} / {r.advanceRecoveryAmount}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(r.currency, r.netAmount)}</td>
                  <td className="p-3 text-right font-semibold tabular-nums">{money(r.currency, r.remainingAmount)}</td>
                  <td className="p-3"><StatusBadge status={r.status} /></td>
                  <td className="p-3">
                    <div className="flex flex-col gap-2">
                      {r.approvalStatus === "pending" && can(actor, "finance.employee_payments.approve") ? (
                        <div className="flex flex-wrap gap-2">
                          <FinanceActionForm action={approveEmployeePaymentAction} submitLabel="Approve" className="inline-flex">
                            <input type="hidden" name="employeePaymentId" value={r.id} />
                            <input type="hidden" name="decision" value="approved" />
                          </FinanceActionForm>
                          <FinanceActionForm action={approveEmployeePaymentAction} submitLabel="Reject" variant="danger" className="flex items-center gap-1">
                            <input type="hidden" name="employeePaymentId" value={r.id} />
                            <input type="hidden" name="decision" value="rejected" />
                            <input name="notes" required placeholder="Reason" className={cn(inputClass, "h-8 w-24 text-xs")} />
                          </FinanceActionForm>
                        </div>
                      ) : null}

                      {(r.status === "approved" || r.status === "partially_paid") && Number(r.remainingAmount) > 0 && can(actor, "finance.employee_payments.pay") ? (
                        <FinanceActionForm action={disburseEmployeePaymentAction} submitLabel="Disburse" className="flex flex-wrap items-center gap-2">
                          <input type="hidden" name="employeePaymentId" value={r.id} />
                          <select name="accountId" className={cn(inputClass, "h-8 w-36 text-xs")}>
                            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          </select>
                          <input name="amount" defaultValue={r.remainingAmount} required className={cn(inputClass, "h-8 w-24 text-xs")} />
                          <input type="date" name="paymentDate" defaultValue={today} required className={cn(inputClass, "h-8 w-32 text-xs")} />
                          <select name="method" defaultValue="bank_transfer" className={cn(inputClass, "h-8 w-24 text-xs")}>
                            <option value="bank_transfer">Bank</option>
                            <option value="upi">UPI</option>
                            <option value="cash">Cash</option>
                          </select>
                          <input name="reference" placeholder="Ref" className={cn(inputClass, "h-8 w-24 text-xs")} />
                        </FinanceActionForm>
                      ) : null}

                      {(r.disbursements?.length ?? 0) > 0 && can(actor, "finance.employee_payments.pay") ? (
                        <div className="flex flex-col gap-1.5 border-t border-border pt-2">
                          {r.disbursements!.map((dbRow) => (
                            <FinanceActionForm key={dbRow.id} action={reverseEmployeeDisbursementAction} submitLabel="Reverse" variant="danger" className="flex flex-wrap items-center gap-1.5">
                              <input type="hidden" name="disbursementId" value={dbRow.id} />
                              <span className="text-xs text-muted">{money(r.currency, dbRow.amount)} · {dbRow.paymentDate}</span>
                              <input name="reason" required placeholder="Reverse reason" className={cn(inputClass, "h-8 w-32 text-xs")} />
                            </FinanceActionForm>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
