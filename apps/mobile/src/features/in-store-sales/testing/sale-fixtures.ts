import { ok } from "@shared/functional";
import type { SaleProduct, SaleVariant } from "@shared/in-store-sale";

export const mockId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const variantOf = (n: number, productName: string, price: number, available = 5, attributes: Record<string, string> = {}): SaleVariant => ({
  variantId: mockId(n), productId: mockId(n + 100), productName, variantAttributes: attributes, sku: `SKU-${n}`,
  unitPrice: { amount: price, currency: "PEN" }, available, volumePrices: [], imageUrl: null,
});

const single = (variant: SaleVariant): SaleProduct => ({ productId: variant.productId, name: variant.productName, imageUrl: null, options: [], variants: [variant] });

export const bag = variantOf(1, "Bolso tote", 49);
export const soldOutBag = variantOf(2, "Bolso agotado", 30, 0);
const polo = (n: number, size: string, color: string, available: number): SaleVariant =>
  ({ ...variantOf(n, "Polo oversize", 45, available, { Color: color, Talla: size }), productId: mockId(103) });
export const poloBlackM = polo(3, "M", "Negro", 4);
export const poloProduct: SaleProduct = { productId: mockId(103), name: "Polo oversize", imageUrl: null,
  options: [{ name: "Color", values: ["Negro", "Blanco"] }, { name: "Talla", values: ["S", "M"] }],
  variants: [polo(4, "S", "Negro", 0), poloBlackM, polo(5, "M", "Blanco", 2)] };

export const bagProduct = single(bag);
export const soldOutProduct = single(soldOutBag);

export const catalogPart = (products: readonly SaleProduct[], next: string | null = null) =>
  ok({ products, next, categories: [{ id: mockId(50), name: "Ropa" }] });
