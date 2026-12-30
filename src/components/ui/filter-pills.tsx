import Link from "next/link";
import { cn } from "@/lib/cn";

export type Pill = { label: string; href: string; count?: number; active: boolean };

/** Round filter pills with counts (design). They are links, so a filter is a shareable URL. */
export function FilterPills({ label, pills }: { label: string; pills: Pill[] }) {
  return (
    <nav aria-label={label} className="flex max-w-full flex-wrap items-center gap-1 rounded-xl bg-surface p-1">
      {pills.map((p) => (
        <Link
          key={p.label}
          href={p.href}
          aria-current={p.active ? "true" : undefined}
          className={cn(
            "inline-flex h-9 items-center gap-1.5 rounded-lg px-2 sm:px-3 text-[13px] font-medium transition-colors",
            p.active
              ? "bg-primary-soft text-primary-ink font-semibold"
              : "text-muted hover:bg-background hover:text-foreground",
          )}
        >
          {p.label}
          {p.count !== undefined ? (
            <span className={cn("rounded-full px-1.5 text-[11.5px] tabular-nums leading-[18px]", p.active ? "bg-primary text-white" : "bg-black/5 text-muted")}>{p.count}</span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
}
