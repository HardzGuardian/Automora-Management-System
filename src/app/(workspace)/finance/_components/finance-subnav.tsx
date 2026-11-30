import Link from "next/link";
import type { Actor } from "@/lib/auth/actor";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/cn";

export type FinanceSubnavTab =
  | "overview"
  | "transactions"
  | "receivables"
  | "outgoing"
  | "accounts"
  | "partner-claims"
  | "employee-payments"
  | "reports";

export function FinanceSubnav({
  actor,
  current,
}: {
  actor: Actor;
  current: FinanceSubnavTab;
}) {
  const candidates: Array<{ key: FinanceSubnavTab; label: string; href: string; show: boolean }> = [
    {
      key: "overview",
      label: "Overview",
      href: "/finance",
      show:
        can(actor, "finance.invoices.read") ||
        can(actor, "finance.payments.read") ||
        can(actor, "finance.expenses.read") ||
        can(actor, "finance.accounts.read"),
    },
    {
      key: "transactions",
      label: "Transactions",
      href: "/finance/transactions",
      show: can(actor, "finance.transactions.read") || can(actor, "finance.accounts.read") || can(actor, "finance.reports.read"),
    },
    {
      key: "receivables",
      label: "Receivables & advances",
      href: "/finance/receivables",
      show: can(actor, "finance.invoices.read") || can(actor, "finance.payments.read") || can(actor, "finance.refunds.read"),
    },
    {
      key: "outgoing",
      label: "Payees & outgoing",
      href: "/finance/outgoing",
      show: can(actor, "finance.expenses.read") || can(actor, "finance.payees.read"),
    },
    {
      key: "accounts",
      label: "Accounts & reconciliation",
      href: "/finance/accounts",
      show: can(actor, "finance.accounts.read") || can(actor, "finance.transfers.record") || can(actor, "finance.reconcile.manage"),
    },
    {
      key: "partner-claims",
      label: "Partner claims",
      href: "/finance/partner-claims",
      show: can(actor, "finance.partner_claims.read") || can(actor, "finance.partner_claims.submit"),
    },
    {
      key: "employee-payments",
      label: "Employee payments",
      href: "/finance/employee-payments",
      show: can(actor, "finance.employee_payments.read"),
    },
    {
      key: "reports",
      label: "Reports",
      href: "/finance-reports",
      show: can(actor, "finance.reports.read"),
    },
  ];
  const items = candidates.filter((i) => i.show);

  return (
    <nav aria-label="Finance workspaces" className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-surface p-1.5">
      {items.map((item) => (
        <Link
          key={item.key}
          href={item.href}
          aria-current={item.key === current ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            item.key === current
              ? "bg-primary text-white"
              : "text-body hover:bg-background hover:text-foreground",
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
