import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@core/app/components/ui/popover";
import { TableHead } from "@core/app/components/ui/table";

/**
 * A metric's column header with its definition one tap away. The definition is a popover (it opens on touch and by keyboard);
 * a hidden copy is the button's description, so a screen reader hears it without opening anything.
 * The header is named by the metric alone (`aria-labelledby`), so the button's own label is not read into every cell.
 */
export function MetricHead({ metric, children, className, align = "start" }: { metric: string; children: ReactNode; className?: string; align?: "start" | "end" }) {
  const { t } = useTranslation();
  const labelId = useId();
  const descriptionId = useId();
  return (
    <TableHead scope="col" aria-labelledby={labelId} className={className}>
      <span className={align === "end" ? "inline-flex items-center justify-end gap-1" : "inline-flex items-center gap-1"}>
        <span id={labelId} data-slot="metric-label">{metric}</span>
        <span id={descriptionId} hidden>{children}</span>
        <Popover>
          <PopoverTrigger asChild>
            {/* data-slot="button" on purpose: the trigger would otherwise replace it with popover-trigger and the touch-target rule of app.css (keyed on it) would not apply. */}
            <Button data-slot="button" type="button" variant="ghost" size="icon-xs" aria-label={t("publicationWeeks.help.label", { metric })} aria-describedby={descriptionId}>
              <Info aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align={align} className="w-64 gap-1">
            <p className="font-medium">{metric}</p>
            <div className="text-muted-foreground">{children}</div>
          </PopoverContent>
        </Popover>
      </span>
    </TableHead>
  );
}
