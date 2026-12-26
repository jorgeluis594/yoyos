import { comparableText } from "@shared/comparable-text";
import { priceLine } from "@shared/discounts";
import { multiply, type Money } from "@shared/money";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { resolveLineUnitPrice } from "@shared/volume-prices";

export type PickerVariant = Readonly<{ id: string; attributes: Readonly<Record<string, string>>; sku: string | null; price: number; stock: number;
  volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: number }>[] }>;
/** A product of the offered catalog. Prices are bare numbers in its currency. */
export type PickerProduct = Readonly<{ id: string; name: string; currency: Money["currency"]; variants: readonly PickerVariant[];
  promotions?: Parameters<typeof priceLine>[0]["promotions"]; photoUrl: string | null }>;
/** Where the stock of a picker comes from: the warehouse of an order, or the one a new chat order would leave from. */
export type PickerPlace = Readonly<{ orderId: string }> | Readonly<{ newChatOrder: true }>;
/** The marked value of each attribute, by attribute name. */
export type ChosenValues = Readonly<Record<string, string>>;

/** The attributes of a product in the order its variants carry them. */
export const attributeNames = (product: PickerProduct): readonly string[] => [...new Set(product.variants.flatMap((variant) => Object.keys(variant.attributes)))];
export const attributeValues = (product: PickerProduct, name: string): readonly string[] =>
  [...new Set(product.variants.flatMap((variant) => variant.attributes[name] !== undefined ? [variant.attributes[name]] : []))];

const sameText = (a: string, b: string) => comparableText(a) === comparableText(b);
const fits = (variant: PickerVariant, values: ChosenValues) => Object.entries(values).every(([name, value]) => variant.attributes[name] === value);

/** What arrives marked: what the buyer said and every attribute with a single value. Nothing else. */
export function initialValues(product: PickerProduct, said: ChosenValues = {}): ChosenValues {
  return Object.fromEntries(attributeNames(product).flatMap((name) => {
    const values = attributeValues(product, name);
    const stated = Object.entries(said).find(([key]) => sameText(key, name))?.[1];
    const value = stated === undefined ? undefined : values.find((candidate) => sameText(candidate, stated));
    const marked = value ?? (values.length === 1 ? values[0] : undefined);
    return marked === undefined ? [] : [[name, marked]];
  }));
}

/** The variant of the marked values, once every attribute has one. */
export function chosenVariant(product: PickerProduct, values: ChosenValues, unavailable: ReadonlySet<string> = new Set()): PickerVariant | null {
  const names = attributeNames(product);
  if (names.some((name) => values[name] === undefined)) return null;
  return product.variants.find((variant) => !unavailable.has(variant.id) && fits(variant, values)) ?? null;
}

export type ValueOption = Readonly<{ value: string; sold: boolean;
  /** The stock of the combination, only for a value of the last attribute once the others are marked. */
  stock: number | null }>;

/**
 * The values of one attribute. Only the last attribute can be disabled and shows stock: an earlier one is always open, so a seller can always
 * change their mind, and marking it unmarks what no longer exists with it (`chooseValue`).
 */
export function valueOptions(product: PickerProduct, values: ChosenValues, name: string, unavailable: ReadonlySet<string> = new Set()): readonly ValueOption[] {
  const names = attributeNames(product);
  const others = names.filter((other) => other !== name);
  const last = names.at(-1) === name;
  const marked = Object.fromEntries(others.flatMap((other) => values[other] === undefined ? [] : [[other, values[other]]]));
  const complete = others.every((other) => values[other] !== undefined);
  return attributeValues(product, name).map((value) => {
    const variants = product.variants.filter((variant) => !unavailable.has(variant.id) && fits(variant, { ...(last ? marked : {}), [name]: value }));
    return { value, sold: variants.length > 0, stock: last && complete ? variants[0]?.stock ?? null : null };
  });
}

/** Marks a value and keeps of the other marks those that are still sold with it. */
export const chooseValue = (product: PickerProduct, values: ChosenValues, name: string, value: string): ChosenValues =>
  chooseValues(product, values, { [name]: value });

/** Starts from `chosen` and adds each of the other marks only while some variant still has them all. */
export function chooseValues(product: PickerProduct, values: ChosenValues, chosen: ChosenValues): ChosenValues {
  let next: Record<string, string> = { ...chosen };
  for (const other of attributeNames(product)) {
    const kept = chosen[other] === undefined ? values[other] : undefined;
    if (kept !== undefined && product.variants.some((variant) => fits(variant, { ...next, [other]: kept }))) next = { ...next, [other]: kept };
  }
  return next;
}

/** A typed quantity from 1 to the limit of a line, or why it is not one. An empty field counts as the 1 it shows. */
export function choiceQuantity(text: string): Readonly<{ quantity: number | null; aboveLimit: boolean }> {
  const typed = text.trim() || "1";
  const value = /^\d+$/.test(typed) ? Number(typed) : null;
  return { quantity: value !== null && value >= 1 && value <= maxOrderLineQuantity ? value : null, aboveLimit: value !== null && value > maxOrderLineQuantity };
}

/** One unit of a variant before and after the product's promotions, at the price of `quantity` units. */
export function variantPrice(product: PickerProduct, variant: PickerVariant, quantity = 1): Readonly<{ regular: Money; reduced: Money }> {
  const money = (amount: number): Money => ({ amount, currency: product.currency });
  const regular = resolveLineUnitPrice({ kind: "new", pricing: { salePrice: money(variant.price),
    volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) })) } }, quantity);
  return { regular, reduced: priceLine({ regularUnitPrice: regular, promotions: product.promotions ?? [], manual: null }).unitPrice };
}

/** Quantity times the current price; core decides on save. */
export function variantAmount(product: PickerProduct, variant: PickerVariant, quantity: number): Money {
  const unit = variantPrice(product, variant, quantity).reduced;
  const amount = multiply(unit)(quantity);
  return amount.success ? amount.data : unit;
}

/** «Azul / L», or the product's name when it has no options. */
export const variantLabel = (product: PickerProduct, variant: PickerVariant) => Object.values(variant.attributes).join(" / ") || product.name;
