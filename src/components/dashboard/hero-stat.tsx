import Link from "next/link";
import { Icon, type IconName } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

type Tone = "danger" | "warning" | "info" | "success" | "neutral";

const TONE: Record<Tone, string> = {
  danger: "bg-danger-soft text-danger",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
  success: "bg-success-soft text-success",
  neutral: "bg-background text-muted",
};

/** A "needs attention" card: what it is, how many, and one line saying what to do or that all is well. */
export function HeroStat({ label, value, hint, icon, tone, href }: { label: string; value: number; hint: string; icon: IconName; tone: Tone; href: string }) {
  const t = TONE[value === 0 && tone !== "info" ? "neutral" : tone];
  return (
    <Link href={href} className="group flex min-w-0 items-start justify-between gap-2 rounded-2xl border border-border bg-surface p-4 shadow-[var(--elev-1)] transition-all hover:border-primary/40 hover:shadow-[var(--elev-2)] xl:p-5">
      <span className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-semibold text-body">{label}</span>
        <span className="my-1 text-[2rem] leading-9 font-semibold tracking-tight text-foreground tabular-nums">{value}</span>
        <span className="mt-1 text-[12.5px] text-muted">{hint}</span>
      </span>
      <span aria-hidden="true" className={cn("inline-flex size-9 flex-none sm:size-11 items-center justify-center rounded-xl", t)}>
        <Icon name={icon} size={21} />
      </span>
    </Link>
  );
}

/** One quiet number in the overview strip. */
export function StripStat({ label, value, note, href }: { label: string; value: number; note?: string; href: string }) {
  return (
    <Link href={href} className="flex flex-1 basis-[136px] flex-col gap-0.5 px-5 py-3.5 hover:bg-background">
      <span className="text-[12.5px] text-muted">{label}</span>
      <span className="text-[1.5rem] font-semibold leading-8 tabular-nums tracking-tight text-foreground">{value}</span>
      {note ? <span className="text-[11.5px] text-muted">{note}</span> : null}
    </Link>
  );
}
