import { isPrivateStoreTheme, type PrivateStoreThemeId, type StorefrontThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";

/**
 * A private design's checkout shows one payment method: the customer's «Pago favorito», or `firstTimeMethodId` on their first checkout and while they have none.
 * Its confirmation sends `favoriteMethodId` in a hidden field, which becomes the favorite of a customer without one, so their next checkout shows it.
 * Ids of the store's own payment methods, fixed in code because each private design belongs to one store.
 */
export type PrivateCheckoutPayments = Readonly<{ firstTimeMethodId: string; favoriteMethodId: string }>;

/** `null`: the design's checkout shows every visible method, like the public themes. */
const byTheme: Readonly<Record<PrivateStoreThemeId, PrivateCheckoutPayments | null>> = {
  // Bah import's «Billetera» (first time) and «Billetera 2» (favorite).
  rosa: { firstTimeMethodId: "c19606b7-b98c-4543-88c7-170eae6e9607", favoriteMethodId: "c22af8c3-f1f5-4415-870c-51bdd3cd5b00" },
};

export function privateCheckoutPaymentsOf(theme: StorefrontThemeId | null | undefined): PrivateCheckoutPayments | null {
  return theme && isPrivateStoreTheme(theme) ? byTheme[theme] : null;
}
