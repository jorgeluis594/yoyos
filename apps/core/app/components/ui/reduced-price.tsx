import { cn } from "cn";

/**
 * The regular price struck through next to what is charged. `regular` and `price` come formatted; `spokenText` is what a screen reader
 * says instead of the two amounts, already translated («Antes S/ 50.00, ahora S/ 40.00»).
 */
export function ReducedPrice({ regular, price, spokenText, className }: Readonly<{ regular: string; price: string; spokenText: string; className?: string }>) {
  return (
    <span data-slot="reduced-price" className={cn("relative inline-flex flex-wrap items-baseline gap-x-2 tabular-nums", className)}>
      <span className="sr-only">{spokenText}</span>
      <s aria-hidden="true" className="font-normal text-muted-foreground">{regular}</s>
      <span aria-hidden="true">{price}</span>
    </span>
  );
}
