import { useCallback, useSyncExternalStore } from "react";
import { z } from "zod";
import { add, currencies, multiply, type Money } from "@shared/money";
import { resolveUnitPrice } from "@shared/volume-prices";
import type { DiscountValue } from "@shared/discounts";
import { discountValueSchema } from "@shared/contracts/order-discounts";
import { promotedUnitPrice } from "@core/src/features/products/domain/catalog-product";

/** Cart limits; the server enforces the same ones in `continueToCheckoutSchema`. */
export const maxCartLines = 30;
export const maxCartQuantity = 99;

const moneySchema = z.object({ amount: z.number(), currency: z.enum(currencies) });
const lineSchema = z.object({ variantId: z.uuid(), productId: z.uuid(), quantity: z.number().int().min(1).max(maxCartQuantity),
  /** Last price and display data the buyer saw; the order always uses the server price. */
  price: moneySchema, productName: z.string(), attributes: z.record(z.string(), z.string()),
  imageUrl: z.string().nullable(),
  /** Tiers of the variant at the last refresh; a line stored before they existed reads `[]` until the next refresh. */
  volumePrices: z.array(z.object({ minQuantity: z.number().int(), unitPrice: moneySchema })).default([]),
  /** Values of the promotions active at the last refresh; `price` and the tiers stay regular. A line stored before them reads `[]`. */
  promotions: z.array(discountValueSchema).default([]) });
/** `continued`: this cart's current order id was already sent to Continuar. Absent in carts stored before it existed, which read as `false`. */
const cartSchema = z.object({ orderId: z.uuid(), lines: z.array(lineSchema).max(maxCartLines), continued: z.boolean().optional() });
export type CatalogCartLine = z.infer<typeof lineSchema>;
export type CatalogCart = z.infer<typeof cartSchema>;

const newOrderId = (): string => crypto.randomUUID();
export const emptyCart = (orderId = newOrderId()): CatalogCart => ({ orderId, lines: [] });

/** What one unit of the line costs without promotion: the sale price, or the price of the tier its quantity reaches. */
export const lineRegularPrice = (line: CatalogCartLine): Money => resolveUnitPrice({ salePrice: line.price, volumePrices: line.volumePrices }, line.quantity);
/** What the buyer is shown, and charged, for one unit. */
export const lineUnitPrice = (line: CatalogCartLine): Money => promotedUnitPrice(lineRegularPrice(line), line.promotions);

/** The line's amount and the cart's subtotal, always through `shared/money.ts`; `null` only when money arithmetic cannot represent the amount. */
export function lineAmount(line: CatalogCartLine): Money | null {
  const amount = multiply(lineUnitPrice(line))(line.quantity);
  return amount.success ? amount.data : null;
}
export function cartSubtotal(lines: readonly CatalogCartLine[]): Money | null {
  if (!lines.length) return null;
  let subtotal: Money = { amount: 0, currency: lines[0].price.currency };
  for (const line of lines) {
    const amount = lineAmount(line);
    const next = amount && add(amount)(subtotal);
    if (!next?.success) return null;
    subtotal = next.data;
  }
  return subtotal;
}

const content = (lines: readonly CatalogCartLine[]) => JSON.stringify(lines.map((line) => [line.variantId, line.quantity, lineUnitPrice(line).amount]));
/** The order id stays while lines, quantities and shown prices stay the same, so repeating Continuar opens the same order. A new id drops `continued`: that order was never sent. */
export function withLines(cart: CatalogCart, lines: CatalogCartLine[], nextId = newOrderId): CatalogCart {
  return content(lines) === content(cart.lines) ? { ...cart, lines } : { orderId: nextId(), lines };
}

/** `clamped` when the limit kept some units out; `at_limit` when none fit and the cart is unchanged. */
export type AddToCartResult = Readonly<{ kind: "added"; cart: CatalogCart; clamped: boolean }> | Readonly<{ kind: "line_limit" }> | Readonly<{ kind: "at_limit" }>;
/** Adding a variant already in the cart adds to its line, without passing the variant's available quantity or 99. */
export function addToCart(cart: CatalogCart, line: CatalogCartLine, maxQuantity: number, nextId = newOrderId): AddToCartResult {
  const existing = cart.lines.find((item) => item.variantId === line.variantId);
  if (!existing && cart.lines.length >= maxCartLines) return { kind: "line_limit" };
  const before = existing?.quantity ?? 0;
  const quantity = Math.min(before + line.quantity, maxQuantity, maxCartQuantity);
  if (quantity <= before) return { kind: "at_limit" };
  const lines = existing
    ? cart.lines.map((item) => item.variantId === line.variantId ? { ...line, volumePrices: item.volumePrices, quantity } : item)
    : [...cart.lines, { ...line, quantity }];
  return { kind: "added", cart: withLines(cart, lines, nextId), clamped: quantity < before + line.quantity };
}

export const setLineQuantity = (cart: CatalogCart, variantId: string, quantity: number, nextId = newOrderId) =>
  withLines(cart, cart.lines.map((line) => line.variantId === variantId ? { ...line, quantity: Math.max(1, Math.min(quantity, maxCartQuantity)) } : line), nextId);
export const removeLine = (cart: CatalogCart, variantId: string, nextId = newOrderId) =>
  withLines(cart, cart.lines.filter((line) => line.variantId !== variantId), nextId);

type FreshVariant = Readonly<{ variantId: string; productName: string; attributes: Readonly<Record<string, string>>; price: Money; imageUrl: string | null;
  volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: Money }>[]; promotions: readonly DiscountValue[] }>;
/** Current prices replace the shown ones; a changed price is a changed cart and gets a new order id. */
export function applyRefresh(cart: CatalogCart, variants: readonly FreshVariant[], nextId = newOrderId): CatalogCart {
  const byId = new Map(variants.map((variant) => [variant.variantId, variant]));
  return withLines(cart, cart.lines.map((line) => {
    const fresh = byId.get(line.variantId);
    return fresh ? { ...line, productName: fresh.productName, attributes: { ...fresh.attributes }, price: { ...fresh.price }, imageUrl: fresh.imageUrl,
      volumePrices: fresh.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { ...tier.unitPrice } })), promotions: [...fresh.promotions] } : line;
  }), nextId);
}

// Storage can be blocked (private mode, some in-app browsers): the cart then lives only while the page is open.
const storageKey = (companyId: string) => `yoyos.catalog-cart.${companyId}`;
const changeEvent = "yoyos:catalog-cart";
const memory = new Map<string, string>();
const snapshots = new Map<string, Readonly<{ raw: string | null; cart: CatalogCart }>>();

function readRaw(companyId: string) {
  try { return window.localStorage.getItem(storageKey(companyId)); } catch { return memory.get(companyId) ?? null; }
}

export function readCart(companyId: string): CatalogCart {
  const raw = readRaw(companyId);
  const cached = snapshots.get(companyId);
  if (cached && cached.raw === raw) return cached.cart;
  let cart = emptyCart();
  try { const parsed = cartSchema.safeParse(raw ? JSON.parse(raw) : null); if (parsed.success) cart = parsed.data; } catch { /* corrupt cart starts empty */ }
  snapshots.set(companyId, { raw, cart });
  return cart;
}

export function writeCart(companyId: string, cart: CatalogCart) {
  const raw = JSON.stringify(cart);
  try { window.localStorage.setItem(storageKey(companyId), raw); } catch { memory.set(companyId, raw); }
  window.dispatchEvent(new Event(changeEvent));
}

/** Remembers that the cart's current order was sent to Continuar, so the storefront may ask later whether it was confirmed. */
export function markContinued(companyId: string, orderId: string) {
  const cart = readCart(companyId);
  if (readRaw(companyId) !== null && cart.orderId === orderId && !cart.continued) writeCart(companyId, { ...cart, continued: true });
}

/** Called when the storefront learns the order was confirmed in the checkout: only the cart that created that order is emptied. */
export function clearCartForOrder(companyId: string, orderId: string) {
  if (readRaw(companyId) !== null && readCart(companyId).orderId === orderId) writeCart(companyId, emptyCart());
}

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("storage", onChange);
  return () => { window.removeEventListener(changeEvent, onChange); window.removeEventListener("storage", onChange); };
}

const serverCart = emptyCart("00000000-0000-4000-8000-000000000000");
/** The cart of this business in this browser, shared by every component that shows or edits it. */
export function useCatalogCart(companyId: string) {
  const cart = useSyncExternalStore(subscribe, () => readCart(companyId), () => serverCart);
  const update = useCallback((next: CatalogCart) => writeCart(companyId, next), [companyId]);
  return [cart, update] as const;
}
