"use client";

import { Icon, type IconName } from "@/components/ui/icons";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const icons: Record<string, IconName> = {
  company: "apps", users: "team", employees: "employees", roles: "lock", numbering: "list",
  preferences: "settings", audit: "reports", "recycle-bin": "archived", security: "warning",
};
export function SettingsTabs({ tabs }: { tabs: { href: string; label: string }[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Settings sections" className="grid w-full grid-cols-2 gap-1 rounded-xl border border-border bg-surface p-2 shadow-[var(--elev-1)] sm:grid-cols-3 lg:sticky lg:top-20 lg:w-56 lg:grid-cols-1">
      {tabs.map((t) => {
        const active = pathname === t.href || pathname.startsWith(`${t.href}/`);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn("flex min-h-10 items-center gap-2.5 rounded-lg px-2 text-[13px] font-medium sm:px-3", active ? "bg-primary-soft text-primary-ink" : "text-foreground hover:bg-primary-soft")}
          >
            <Icon name={icons[t.href.split("/").at(-1)!] ?? "settings"} size={16} className="shrink-0" />
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
