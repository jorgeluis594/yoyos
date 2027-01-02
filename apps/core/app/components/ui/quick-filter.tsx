import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/** The box around the quick filters of a list, which is their accessible group. */
export function QuickFilterGroup({ label, className, children }: Readonly<{ label: string; className?: string; children: ReactNode }>) {
  return <div role="group" aria-label={label} className={cn("inline-flex flex-wrap gap-1 rounded-[var(--radius-control)] bg-muted p-1", className)}>{children}</div>;
}

/** One quick filter with what the list would hold with it; `pressed` when it is on. */
export function QuickFilter({ pressed, count, label, onPressedChange }: Readonly<{ pressed: boolean; count: number; label: string; onPressedChange: () => void }>) {
  return <button type="button" aria-pressed={pressed} onClick={onPressedChange}
    className={`inline-flex min-h-8 items-center gap-2 rounded-[calc(var(--radius-control)-2px)] border px-2.5 text-sm font-medium whitespace-nowrap max-md:min-h-touch ${pressed ? "border-border bg-card text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>
    {pressed && <Check className="size-3.5" aria-hidden="true" />}{label}<span className="sr-only">, </span>
    <span className={`inline-flex h-5 min-w-5 items-center justify-center rounded-[var(--radius-badge)] px-1.5 text-xs font-semibold tabular-nums ${pressed ? "bg-primary text-primary-foreground" : "bg-foreground/10 text-foreground"}`}>{count}</span>
  </button>;
}
