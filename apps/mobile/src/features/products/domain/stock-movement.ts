import { salesTimeZone } from "@shared/orders-date";

/** The screen models keep core's names; every string field a later core release may extend stays a plain string. */
export type MovementVariant = Readonly<{
  id: string; productId: string; productName: string; optionValues: readonly string[]; status: string; productHidden: boolean;
}>;
export type StockMovement = Readonly<{
  id: string; createdAt: string; kind: string; saleOrigin: string | null; variant: MovementVariant; quantity: number; resultingStock: number; note: string | null;
  actor: Readonly<{ kind: string; name?: string | undefined }>;
  order: Readonly<{ id: string; number: number }> | null;
  /** Only with branches: whose stock `resultingStock` is. */
  warehouse?: Readonly<{ id: string; name: string }> | undefined;
}>;
export type StockMovementPage = Readonly<{ items: readonly StockMovement[]; page: number; pageSize: number; total: number; variant: MovementVariant | null }>;
export type SearchedVariant = Readonly<{ id: string; optionValues: readonly string[]; sku: string | null; stock: number; status: string }>;
export type SearchedProduct = Readonly<{ id: string; name: string; hidden: boolean; hasOptions: boolean; variants: readonly SearchedVariant[] }>;

/** A variant picked from the search, with what the adjustment form and the history filter need to show it. */
export type VariantChoice = Readonly<{
  variantId: string; productId: string; productName: string; optionValues: readonly string[]; stock: number; status: string; hidden: boolean;
}>;

export const movementKindFilters = ["sale", "cancellation", "order_edit", "adjustment", "count_edit", "initial_stock"] as const;
export type MovementKindFilter = (typeof movementKindFilters)[number];
export const isKindFilter = (value: unknown): value is MovementKindFilter => movementKindFilters.some((kind) => kind === value);

export const kindLabelKey = (kind: string): string => isKindFilter(kind) ? `stockKind_${kind}` : "stockKind_other";
export const originLabelKey = (origin: string | null): string | null => origin === "catalog" || origin === "whatsapp" ? `stockOrigin_${origin}` : null;

/** «M / Azul», or the product name alone for a product without options. */
export const variantLabel = (variant: Readonly<{ productName: string; optionValues: readonly string[] }>): string =>
  variant.optionValues.length ? `${variant.productName} · ${variant.optionValues.join(" / ")}` : variant.productName;

const minus = "\u2212";
/** «+12» and «−2»: the sign carries the meaning. */
export const signedQuantity = (quantity: number): string => quantity > 0 ? `+${quantity}` : quantity < 0 ? `${minus}${Math.abs(quantity)}` : "0";

/** «18/12/2026 16:42» in the business time zone. */
export function movementDate(iso: string): string {
  const parts = new Intl.DateTimeFormat("es-PE", { timeZone: salesTimeZone, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })
    .formatToParts(new Date(iso));
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  const hour = part("hour") === "24" ? "00" : part("hour");
  return `${part("day")}/${part("month")}/${part("year")} ${hour}:${part("minute")}`;
}

/** Appends a page, dropping what an earlier page already showed: a movement recorded between two pages shifts the page boundaries. */
export function appendPage(loaded: readonly StockMovement[], next: readonly StockMovement[]): readonly StockMovement[] {
  const seen = new Set(loaded.map((movement) => movement.id));
  return [...loaded, ...next.filter((movement) => !seen.has(movement.id))];
}

export function variantChoices(products: readonly SearchedProduct[]): readonly VariantChoice[] {
  return products.flatMap((product) => product.variants.map((variant) => ({
    variantId: variant.id, productId: product.id, productName: product.name, optionValues: variant.optionValues, stock: variant.stock, status: variant.status, hidden: product.hidden,
  })));
}
