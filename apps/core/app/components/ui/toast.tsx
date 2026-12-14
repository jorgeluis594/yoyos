import type { ReactNode } from "react";
import { X } from "lucide-react";
import { Toast as ToastPrimitive } from "radix-ui";
import { useTranslation } from "react-i18next";
import { cn } from "cn";

type Props = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  /** A link or button shown next to the message; `altText` says how to reach it without the toast. */
  action?: Readonly<{ element: ReactNode; altText: string }>;
  duration?: number;
  className?: string;
  /** `error` keeps the same floating notice for a change that was not saved. */
  tone?: "success" | "error";
}>;

/** A success notice that floats over the page instead of taking room in it, and closes by itself. */
export function SuccessToast({ open, onOpenChange, children, action, duration = 6000, className, tone = "success" }: Props) {
  const { t } = useTranslation();
  return <ToastPrimitive.Provider duration={duration} label={t("common.notification")}>
    <ToastPrimitive.Root data-slot="toast" open={open} onOpenChange={onOpenChange} type="foreground"
      className={cn("grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 rounded-[var(--radius-card)] border border-border bg-card p-3 text-sm text-card-foreground shadow-lg data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom-2 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)]", className)}>
      <ToastPrimitive.Description data-slot="toast-message" className={tone === "error" ? "text-destructive" : "text-[var(--success)]"}>{children}</ToastPrimitive.Description>
      <ToastPrimitive.Close aria-label={t("common.closeNotification")} className="row-span-2 self-start rounded-sm p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"><X aria-hidden="true" className="size-4" /></ToastPrimitive.Close>
      {action && <ToastPrimitive.Action asChild altText={action.altText}>{action.element}</ToastPrimitive.Action>}
    </ToastPrimitive.Root>
    <ToastPrimitive.Viewport label={t("common.notifications", { hotkey: "{hotkey}" })} className="fixed bottom-4 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 gap-2 outline-none sm:left-auto sm:right-4 sm:translate-x-0" />
  </ToastPrimitive.Provider>;
}
