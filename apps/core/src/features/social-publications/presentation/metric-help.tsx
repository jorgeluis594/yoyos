import { useId, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Info } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@core/app/components/ui/popover";

/**
 * A column header with the metric's definition one tap away. The definition is a popover (it opens on hover-less devices too and by keyboard);
 * a hidden copy is the button's description, so a screen reader hears it without opening anything.
 */
export function MetricHeading({ metric, children, align = "start" }: { metric: string; children: ReactNode; align?: "start" | "end" }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <span className={align === "end" ? "inline-flex items-center justify-end gap-1" : "inline-flex items-center gap-1"}>
      <span data-slot="metric-label">{metric}</span>
      <span id={id} hidden>{children}</span>
      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon-xs" aria-label={t("publicationWeeks.help.label", { metric })} aria-describedby={id} data-slot="metric-help">
            <Info aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align={align} className="w-64 gap-1">
          <p className="font-medium">{metric}</p>
          <div className="text-muted-foreground">{children}</div>
        </PopoverContent>
      </Popover>
    </span>
  );
}
