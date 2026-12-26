import { useState } from "react";
import { selectedVariant, type VariantSelection } from "@core/src/features/catalog/presentation/variant-selection";
import type { CatalogProduct, CatalogVariant } from "@core/src/features/products/domain/catalog-product";
import { useCatalogText } from "@core/app/components/catalog-categories";
import { addToCart, maxCartLines, useCatalogCart } from "@core/app/lib/catalog-cart-storage";

export type PurchaseNotice = Readonly<{ text: string; id: number }>;
export type ProductPurchase = Readonly<{
  selection: VariantSelection;
  /** Also clears the notice. */
  select: (attribute: string, value: string) => void;
  variant: CatalogVariant | null;
  /** Clamped to [1, max]. */
  quantity: number;
  max: number;
  setQuantity: (quantity: number) => void;
  /** Writes the cart through `useCatalogCart`. */
  add: () => void;
  notice: PurchaseNotice;
}>;

/** The product page's purchase state: variant selection, quantity, add to cart and its notice. */
export function useProductPurchase(companyId: string, product: CatalogProduct): ProductPurchase {
  const text = useCatalogText();
  const [cart, updateCart] = useCatalogCart(companyId);
  // `id` changes on every add so the status region gets new content and screen readers repeat an identical message.
  const [notice, setNotice] = useState<PurchaseNotice>({ text: "", id: 0 });
  const notify = (message: string) => setNotice((current) => ({ text: message, id: current.id + 1 }));
  const [selection, setSelection] = useState<VariantSelection>({});
  const [requested, setQuantity] = useState(1);
  const variant = selectedVariant(product, selection);
  const max = variant?.maxQuantity ?? 0;
  const quantity = Math.max(1, Math.min(requested, max));
  const add = () => {
    if (!variant) return;
    const result = addToCart(cart, { variantId: variant.id, productId: product.id, quantity, price: variant.price,
      productName: product.name, attributes: { ...variant.attributes }, imageUrl: product.photos[variant.photoIndex ?? 0]?.smallUrl ?? null, volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { ...tier.unitPrice } })), promotions: [...variant.promotions ?? []] }, variant.maxQuantity);
    if (result.kind === "line_limit") { notify(text("catalogProduct.lineLimit", { limit: maxCartLines })); return; }
    if (result.kind === "at_limit") { notify(text("catalogProduct.atLimit")); return; }
    updateCart(result.cart);
    setQuantity(1);
    notify(text(result.clamped ? "catalogProduct.addedClamped" : "catalogProduct.added"));
  };
  const select = (attribute: string, value: string) => { setSelection({ ...selection, [attribute]: value }); notify(""); };
  return { selection, select, variant, quantity, max, setQuantity, add, notice };
}
