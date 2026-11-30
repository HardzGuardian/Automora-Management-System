import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadActor } from "@/lib/auth/load-actor";
import { ALL_PERMISSION_KEYS, SYSTEM_ROLES } from "@/lib/permissions";
import { createClient } from "@/modules/clients";
import {
  allocateAdvanceToInvoices,
  approveEmployeePaymentRecord,
  completeAccountReconciliation,
  confirmReceipt,
  createEmployeePaymentRecord,
  createExpense,
  createExpenseCategory,
  createFinancialAccount,
  createInvoiceDraft,
  createPayee,
  disburseEmployeePayment,
  getAccountMovementReport,
  getClientFinanceSummaryReport,
  getEmployeePaymentRegisterReport,
  getExpenseRegisterReport,
  getFinanceCommandCentreSummary,
  getMonthlyFinanceSummaryReport,
  getPartnerSpendingReport,
  getPayeeHistoryReport,
  getReceivablesAging,
  getServiceRevenueReport,
  importStatementCsvLines,
  issueInvoice,
  listAccountTransactions,
  listFinancialAccounts,
  listOpenSalaryAdvances,
  listPartnerClaims,
  listReceipts,
  recordAccountTransfer,
  recordClientRefund,
  recordExpensePayment,
  recordPayeeRefund,
  recordReceipt,
  reimbursePartnerClaim,
  reverseAccountTransfer,
  reverseEmployeeDisbursement,
  reverseReceipt,
  reverseReimbursement,
  reviewExpenseApproval,
  reviewPartnerClaim,
  startAccountReconciliation,
  submitPartnerClaim,
} from "@/modules/finance";
import { createProject } from "@/modules/projects";
import { updatePreferences } from "@/modules/settings";
import { createCompany, createEmployee, createUser, grantPermissions } from "@/test/factories";

async function setupWorld() {
  const company = await createCompany();
  const u1 = await createUser(company.id);
  const emp1 = await createEmployee(company.id, { userId: u1.id, fullName: "Partner Alice" });
  await grantPermissions(company.id, u1.id, ALL_PERMISSION_KEYS as never, `Admin-${randomUUID().slice(0, 6)}`);

  const u2 = await createUser(company.id);
  const emp2 = await createEmployee(company.id, { userId: u2.id, fullName: "Partner Bob" });
  await grantPermissions(company.id, u2.id, ALL_PERMISSION_KEYS as never, `CoAdmin-${randomUUID().slice(0, 6)}`);

  const financeNoPayrollUser = await createUser(company.id);
  await grantPermissions(
    company.id,
    financeNoPayrollUser.id,
    ["finance.reports.read", "finance.transactions.read", "finance.accounts.read", "finance.invoices.read"] as never,
    `Viewer-${randomUUID().slice(0, 6)}`,
  );

  const managerUser = await createUser(company.id);
  await grantPermissions(company.id, managerUser.id, SYSTEM_ROLES.Manager as never, `Mgr-${randomUUID().slice(0, 6)}`);

  const admin1 = await loadActor(u1.id);
  const admin2 = await loadActor(u2.id);
  const viewerNoPayroll = await loadActor(financeNoPayrollUser.id);
  const manager = await loadActor(managerUser.id);

  const client = await createClient(admin1, { name: "Vertex Motors" });
  const project = await createProject(admin1, {
    name: "Automation Build",
    type: "Client",
    clientId: client.id,
    ownerEmployeeId: emp1.id,
    budgetAmount: "100000.00",
  });
  const cat = await createExpenseCategory(admin1, { name: `Cloud-${randomUUID().slice(0, 4)}` });

  return { company, admin1, admin2, viewerNoPayroll, manager, emp1, emp2, client, project, cat };
}

describe("Complete Finance Management System integration", () => {
  it("tracks accounts, internal transfers, reversals, and preserves net company cash", async () => {
    const w = await setupWorld();

    const bank = await createFinancialAccount(w.admin1, {
      name: "HDFC Bank",
      type: "bank",
      openingBalance: "10000.00",
      isDefault: true,
    });
    const cash = await createFinancialAccount(w.admin1, {
      name: "Petty Cash",
      type: "cash",
      openingBalance: "2000.00",
    });

    const today = new Date().toISOString().slice(0, 10);
    const transfer = await recordAccountTransfer(w.admin1, {
      fromAccountId: bank.id,
      toAccountId: cash.id,
      amount: "1500.00",
      transferDate: today,
      method: "bank_transfer",
      reference: "XFR-001",
      idempotencyKey: randomUUID(),
    });

    let accounts = await listFinancialAccounts(w.admin1);
    const bankAfter = accounts.find((a) => a.id === bank.id)!;
    const cashAfter = accounts.find((a) => a.id === cash.id)!;
    expect(bankAfter.currentBalance).toBe("8500.00");
    expect(cashAfter.currentBalance).toBe("3500.00");

    // Reversing restores both balances identically
    await reverseAccountTransfer(w.admin1, { transferId: transfer.id, reason: "Duplicate entry" });
    accounts = await listFinancialAccounts(w.admin1);
    expect(accounts.find((a) => a.id === bank.id)!.currentBalance).toBe("10000.00");
    expect(accounts.find((a) => a.id === cash.id)!.currentBalance).toBe("2000.00");

    const acctReport = await getAccountMovementReport(w.admin1, { fromDate: today, toDate: today });
    expect(acctReport.find((r) => r.accountId === bank.id)?.closingBalance).toBe("10000.00");
  });

  it("handles multi-invoice receipts, unallocated client advances, advance allocation, aging, and client refunds", async () => {
    const w = await setupWorld();
    const bank = await createFinancialAccount(w.admin1, { name: "Main Bank", type: "bank", openingBalance: "0.00", isDefault: true });

    const today = new Date().toISOString().slice(0, 10);
    const addDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const d1 = await createInvoiceDraft(w.admin1, {
      clientId: w.client.id,
      projectId: w.project.id,
      dueDate: addDays(5),
      idempotencyKey: randomUUID(),
      items: [{ description: "Phase 1", quantity: "1", unitPrice: "1000.00", discount: "0", taxRate: "0", serviceNameSnapshot: "Consulting" }],
    });
    const inv1 = await issueInvoice(w.admin1, d1.id);

    const d2 = await createInvoiceDraft(w.admin1, {
      clientId: w.client.id,
      projectId: w.project.id,
      dueDate: addDays(50),
      idempotencyKey: randomUUID(),
      items: [{ description: "Phase 2", quantity: "1", unitPrice: "2000.00", discount: "0", taxRate: "0", serviceNameSnapshot: "Implementation" }],
    });
    const inv2 = await issueInvoice(w.admin1, d2.id);

    // Pending receipt does NOT change bank balance
    const pending = await recordReceipt(w.admin1, {
      clientId: w.client.id,
      accountId: bank.id,
      allocations: [
        { invoiceId: inv1.id, amount: "400.00" },
        { invoiceId: inv2.id, amount: "600.00" },
      ],
      amount: "1500.00", // 1000 allocated + 500 unallocated advance
      paymentDate: today,
      method: "bank_transfer",
      reference: "MULTI-1",
      status: "pending",
      idempotencyKey: randomUUID(),
    });
    expect((await listFinancialAccounts(w.admin1)).find((a) => a.id === bank.id)!.currentBalance).toBe("0.00");

    // Confirm receipt (by admin2 if second person active; here default allows confirm, let's confirm via admin2 too)
    await confirmReceipt(w.admin2, pending.id);
    expect((await listFinancialAccounts(w.admin1)).find((a) => a.id === bank.id)!.currentBalance).toBe("1500.00");

    const receiptsList = await listReceipts(w.admin1, { clientId: w.client.id });
    expect(receiptsList.rows[0]?.allocatedTotal).toBe("1000.00");
    expect(receiptsList.rows[0]?.unallocatedAmount).toBe("500.00");

    // Allocate 300 from remaining advance to inv1, and refund 200 back to client
    const allocRes = await allocateAdvanceToInvoices(w.admin1, {
      paymentId: pending.id,
      allocations: [{ invoiceId: inv1.id, amount: "300.00" }],
    });
    expect(allocRes.remainingUnallocated).toBe("200.00");

    await recordClientRefund(w.admin1, {
      clientId: w.client.id,
      paymentId: pending.id,
      accountId: bank.id,
      amount: "200.00",
      refundDate: today,
      method: "bank_transfer",
      reference: "REF-CLI-1",
      reason: "Return unused retainer",
      status: "confirmed",
      idempotencyKey: randomUUID(),
    });
    expect((await listFinancialAccounts(w.admin1)).find((a) => a.id === bank.id)!.currentBalance).toBe("1300.00");

    // Aging at +70 days: inv1 overdue by 65 days (300 left -> 61-90), inv2 overdue by 20 days (1400 left -> 1-30)
    const aging = await getReceivablesAging(w.admin1, addDays(70));
    expect(aging.totals.days61To90).toBe("300.00");
    expect(aging.totals.days1To30).toBe("1400.00");
    expect(aging.totals.totalOutstanding).toBe("1700.00");

    const clientSummary = await getClientFinanceSummaryReport(w.admin1, { fromDate: today, toDate: today });
    expect(clientSummary[0]?.totalRefunded).toBe("200.00");
    const svcReport = await getServiceRevenueReport(w.admin1, { fromDate: today, toDate: today });
    expect(svcReport.some((s) => s.serviceName === "Consulting")).toBe(true);

    // Reversing a receipt with an active refund linked is blocked, and reversing a normal receipt restores balance
    await expect(reverseReceipt(w.admin1, { paymentId: pending.id, reason: "Attempt reverse" })).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("enforces non-self partner claim approval and prevents double-counting operating expenses on reimbursement", async () => {
    const w = await setupWorld();
    const bank = await createFinancialAccount(w.admin1, { name: "Ops Account", type: "bank", openingBalance: "50000.00", isDefault: true });

    // Partner Alice (admin1) submits personal claim for 1200
    const claim = await submitPartnerClaim(w.admin1, {
      partnerEmployeeId: w.emp1.id,
      categoryId: w.cat.id,
      projectId: w.project.id,
      payeeName: "Airline Co",
      description: "Client site flight",
      expenseDate: "2026-04-02",
      amount: "1200.00",
      idempotencyKey: randomUUID(),
    });
    expect(claim.status).toBe("submitted");

    // Self-approval MUST fail
    await expect(reviewPartnerClaim(w.admin1, { claimId: claim.id, decision: "approved" })).rejects.toMatchObject({ code: "FORBIDDEN" });

    // Peer partner Bob (admin2) approves
    const reviewed = await reviewPartnerClaim(w.admin2, { claimId: claim.id, decision: "approved" });
    expect(reviewed.status).toBe("approved");

    // Partial + full reimbursement from Ops Account
    const r1 = await reimbursePartnerClaim(w.admin2, {
      claimId: claim.id,
      accountId: bank.id,
      amount: "500.00",
      reimbursementDate: "2026-04-08",
      method: "upi",
      reference: "REIMB-1",
      idempotencyKey: randomUUID(),
    });
    expect(r1.claimStatus).toBe("partially_reimbursed");

    // Operating Expense register MUST contain ONLY 1 operating expense (1200.00), NOT 1200 + 500!
    const expReg = await getExpenseRegisterReport(w.admin1, { fromDate: "2026-04-01", toDate: "2026-04-30" });
    expect(expReg.rows).toHaveLength(1);
    expect(expReg.rows[0]?.total).toBe("1200.00");

    // Account balance fell by 500.00
    expect((await listFinancialAccounts(w.admin1)).find((a) => a.id === bank.id)!.currentBalance).toBe("49500.00");

    // Reversing reimbursement puts cash back and updates claim status
    await reverseReimbursement(w.admin2, { reimbursementId: r1.reimbursementId, reason: "Wrong UPI ID" });
    expect((await listFinancialAccounts(w.admin1)).find((a) => a.id === bank.id)!.currentBalance).toBe("50000.00");
    const claimsAfter = await listPartnerClaims(w.admin1);
    expect(claimsAfter.find((c) => c.id === claim.id)?.status).toBe("approved");

    const partnerRpt = await getPartnerSpendingReport(w.admin1, { fromDate: "2026-04-01", toDate: "2026-04-30" });
    expect(partnerRpt[0]?.totalSpent).toBe("1200.00");
  });

  it("enforces employee compensation confidentiality, advance recovery, payee refunds, and bank CSV reconciliation", async () => {
    const w = await setupWorld();
    const bank = await createFinancialAccount(w.admin1, { name: "Payroll Bank", type: "bank", openingBalance: "100000.00", isDefault: true });

    // Enable expense approval above 500
    await updatePreferences(w.admin1, { "finance.requireExpenseApproval": true, "finance.approvalThresholdAmount": "500.00" });
    const payee = await createPayee(w.admin1, { name: "AWS India", type: "subscription", defaultCategoryId: w.cat.id });
    const exp = await createExpense(w.admin1, {
      categoryId: w.cat.id,
      payeeId: payee.id,
      payee: "AWS India",
      description: "Monthly hosting",
      expenseDate: "2026-04-03",
      total: "1000.00",
      idempotencyKey: randomUUID(),
    });
    expect(exp.approvalStatus).toBe("pending");
    await expect(
      recordExpensePayment(w.admin1, {
        expenseId: exp.id,
        accountId: bank.id,
        amount: "1000.00",
        paymentDate: "2026-04-04",
        method: "bank_transfer",
        reference: "AWS-1",
        status: "confirmed",
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await reviewExpenseApproval(w.admin2, { expenseId: exp.id, decision: "approved" });
    await recordExpensePayment(w.admin2, {
      expenseId: exp.id,
      accountId: bank.id,
      amount: "1000.00",
      paymentDate: "2026-04-04",
      method: "bank_transfer",
      reference: "AWS-1",
      status: "confirmed",
      idempotencyKey: randomUUID(),
    });
    await recordPayeeRefund(w.admin2, {
      payeeId: payee.id,
      expenseId: exp.id,
      accountId: bank.id,
      amount: "200.00",
      refundDate: "2026-04-06",
      method: "bank_transfer",
      reference: "AWS-REF",
      reason: "Credit refund",
      status: "confirmed",
      idempotencyKey: randomUUID(),
    });

    // Salary advance -> disburse -> salary with advance recovery -> disburse
    const adv = await createEmployeePaymentRecord(w.admin1, {
      employeeId: w.emp1.id,
      paymentType: "salary_advance",
      grossAmount: "10000.00",
      autoApprove: true,
    });
    const advDisb = await disburseEmployeePayment(w.admin1, {
      employeePaymentId: adv.id,
      accountId: bank.id,
      amount: "10000.00",
      paymentDate: "2026-04-05",
      method: "bank_transfer",
      reference: "SAL-ADV-1",
      idempotencyKey: randomUUID(),
    });
    expect(advDisb.status).toBe("paid");

    const openAdvances = await listOpenSalaryAdvances(w.admin1, w.emp1.id);
    expect(openAdvances[0]?.remainingBalance).toBe("10000.00");

    const salary = await createEmployeePaymentRecord(w.admin1, {
      employeeId: w.emp1.id,
      paymentType: "monthly_salary",
      payPeriodStart: "2026-04-01",
      payPeriodEnd: "2026-04-30",
      grossAmount: "50000.00",
      deductionAmount: "2000.00",
      advanceRecoveryAmount: "4000.00",
      recoveries: [{ advancePaymentId: adv.id, amount: "4000.00" }],
    });
    expect(salary.netAmount).toBe("44000.00");
    await approveEmployeePaymentRecord(w.admin2, { employeePaymentId: salary.id, decision: "approved" });
    const salDisb = await disburseEmployeePayment(w.admin2, {
      employeePaymentId: salary.id,
      accountId: bank.id,
      amount: "44000.00",
      paymentDate: "2026-04-30",
      method: "bank_transfer",
      reference: "SAL-APR-1",
      idempotencyKey: randomUUID(),
    });
    expect(salDisb.status).toBe("paid");

    // Advance remaining is now 6000.00
    expect((await listOpenSalaryAdvances(w.admin1, w.emp1.id))[0]?.remainingBalance).toBe("6000.00");

    // Strict confidentiality checks:
    await expect(getEmployeePaymentRegisterReport(w.viewerNoPayroll, { fromDate: "2026-04-01", toDate: "2026-04-30" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listOpenSalaryAdvances(w.manager)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const viewerTxns = await listAccountTransactions(w.viewerNoPayroll, { pageSize: 100 });
    expect(viewerTxns.rows.some((r) => r.category === "employee_payment")).toBe(false);

    // Reverse salary disbursement restores account balance by 44000
    await reverseEmployeeDisbursement(w.admin2, { disbursementId: salDisb.disbursementId, reason: "Re-run payroll" });
    // Bank: 100000 - 1000 (AWS) + 200 (AWS refund) - 10000 (adv) = 89200.00
    expect((await listFinancialAccounts(w.admin1)).find((a) => a.id === bank.id)!.currentBalance).toBe("89200.00");

    // CSV Bank Reconciliation test
    const rec = await startAccountReconciliation(w.admin1, {
      accountId: bank.id,
      statementStartDate: "2026-04-01",
      statementEndDate: "2026-04-30",
      statementOpeningBalance: "100000.00",
      statementClosingBalance: "99000.00",
    });
    const csv = [
      "Date,Description,Reference,Debit,Credit",
      "2026-04-04,AWS India,AWS-1,1000.00,",
    ].join("\n");
    const imported = await importStatementCsvLines(w.admin1, rec.id, csv, {
      dateColumn: "Date",
      descriptionColumn: "Description",
      referenceColumn: "Reference",
      amountMode: "split_debit_credit",
      debitColumn: "Debit",
      creditColumn: "Credit",
    });
    expect(imported.imported).toBe(1);
    expect(imported.autoMatched).toBe(1);

    const completed = await completeAccountReconciliation(w.admin1, rec.id);
    expect(completed.status).toBe("completed");
    expect(completed.unreconciledDifference).toBe("0.00");

    // Check remaining reports & command centre execute cleanly
    const [cmd, monthly, payeeHist] = await Promise.all([
      getFinanceCommandCentreSummary(w.admin1),
      getMonthlyFinanceSummaryReport(w.admin1, { fromDate: "2026-04-01", toDate: "2026-04-30" }),
      getPayeeHistoryReport(w.admin1, { fromDate: "2026-04-01", toDate: "2026-04-30" }),
    ]);
    expect(cmd.totalCashBalance).toBe("89200.00");
    expect(monthly.length).toBeGreaterThan(0);
    expect(payeeHist.some((p) => p.payeeName === "AWS India")).toBe(true);
  });
});
