import Link, { type LinkProps } from "next/link";
import { cn } from "@/lib/cn";

export type SegmentItem = { label: string; href: LinkProps["href"]; active?: boolean };

/** A small link group for switching views (List / Board / Calendar, tabs). The active link has aria-current. */
export function SegmentedNav({ label, items }: { label: string; items: SegmentItem[] }) {
  return (
    <nav aria-label={label} className="grid w-full min-w-0 grid-cols-2 min-[360px]:grid-cols-3 sm:flex sm:w-fit sm:flex-wrap rounded-lg border border-border bg-background p-1">
      {items.map((i) => (
        <Link
          key={i.label}
          href={i.href}
          aria-current={i.active ? "page" : undefined}
          className={cn(
            "inline-flex min-h-8 items-center justify-center rounded-md px-1 text-xs sm:px-3 sm:text-sm font-medium transition-colors",
            i.active ? "bg-surface text-foreground shadow-[var(--elev-2)]" : "text-muted hover:text-foreground",
          )}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
