import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "cn"

const alertVariants = cva(
  "group/alert relative grid w-full gap-0.5 rounded-[var(--radius-card)] border px-3 py-2.5 text-left text-sm has-[>[data-slot=alert-action][data-placement=corner]]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-card text-card-foreground",
        destructive:
          "bg-card text-destructive *:data-[slot=alert-description]:text-destructive/90 *:[svg]:text-current",
        success:
          "border-transparent bg-[var(--success-surface)] text-[var(--success)] *:data-[slot=alert-description]:text-[var(--success)]",
        warning:
          "border-transparent bg-[var(--warning-surface)] text-[var(--warning)] *:data-[slot=alert-description]:text-[var(--warning)]",
        info:
          "border-transparent bg-[var(--info-surface)] text-[var(--info)] *:data-[slot=alert-description]:text-[var(--info)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

/** `destructive` interrupts as `alert`; the other variants announce politely as `status`. */
function Alert({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      data-variant={variant}
      role={variant === "destructive" ? "alert" : "status"}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  )
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        "font-medium group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function AlertDescription({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "text-sm text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4",
        className
      )}
      {...props}
    />
  )
}

/** `corner`: a short action («Reintentar») in the top right corner. `below`: an action whose text may be long («Usar Carla Ríos»), under the message. */
function AlertAction({ className, placement = "corner", ...props }: React.ComponentProps<"div"> & { placement?: "corner" | "below" }) {
  return (
    <div
      data-slot="alert-action"
      data-placement={placement}
      className={cn(placement === "corner" ? "absolute top-2 right-2" : "mt-2 flex flex-wrap gap-2 group-has-[>svg]/alert:col-start-2", className)}
      {...props}
    />
  )
}

export { Alert, AlertTitle, AlertDescription, AlertAction, alertVariants }
