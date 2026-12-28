import { isPrivateStoreTheme, type PrivateStoreThemeId, type StorefrontThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";

/** Whether a private design's checkout asks the buyer «Necesito factura». Fixed in code because each private design belongs to one store. */
const byTheme: Readonly<Record<PrivateStoreThemeId, boolean>> = { rosa: false };

/** Every public theme asks it. */
export function checkoutAsksInvoice(theme: StorefrontThemeId | null | undefined): boolean {
  return theme && isPrivateStoreTheme(theme) ? byTheme[theme] : true;
}
