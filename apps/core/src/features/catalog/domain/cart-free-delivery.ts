import type { Money } from "@shared/money";

/** What the cart knows of the free deliveries: no name, dates or zones, which buyers never see. */
export type CartFreeDelivery = Readonly<{
  offers: readonly Readonly<{ minimum: Money; allZones: boolean }>[];
  /** The store also has delivery paid at destination, which free delivery never covers. */
  hasAtDestination: boolean;
}>;

/** The part of the delivery configuration that says what the store charges. */
export type OfferedDelivery = Readonly<{
  settings: Readonly<{ home: Readonly<{ enabled: boolean }>; agency: Readonly<{ enabled: boolean }> }>;
  zones: readonly Readonly<{ enabled: boolean; options: readonly Readonly<{ method: "home" | "agency"; enabled: boolean;
    price: Money | null; deliveryPayment: "prepaid" | "at_destination" }>[] }>[];
}>;

/** Null when no free delivery is active or the store charges no delivery in advance: the cart then says nothing. */
export function cartFreeDelivery(active: readonly Readonly<{ minimum: Money; zones: Readonly<{ kind: "all" | "some" }> }>[], delivery: OfferedDelivery): CartFreeDelivery | null {
  const options = delivery.zones.filter((zone) => zone.enabled).flatMap((zone) => zone.options)
    .filter((option) => option.enabled && delivery.settings[option.method].enabled);
  if (!active.length || !options.some((option) => option.deliveryPayment === "prepaid" && option.price !== null && option.price.amount > 0)) return null;
  return { offers: active.map((offer) => ({ minimum: offer.minimum, allZones: offer.zones.kind === "all" })),
    hasAtDestination: options.some((option) => option.deliveryPayment === "at_destination") };
}

export type FreeDeliveryProgress =
  | Readonly<{ kind: "missing" | "missing_some_zones"; missing: Money }>
  | Readonly<{ kind: "reached" | "reached_some_zones" }>
  /** Reached for some zones, with a higher minimum left for all. */
  | Readonly<{ kind: "reached_some_missing_all"; missing: Money }>;

const lowest = (offers: CartFreeDelivery["offers"]) => offers.reduce<Money | null>((best, { minimum }) =>
  best === null || minimum.amount < best.amount ? minimum : best, null);

/** What the cart says for these products; null without an offer in their currency. */
export function freeDeliveryProgress({ offers }: CartFreeDelivery, products: Money): FreeDeliveryProgress | null {
  const usable = offers.filter((offer) => offer.minimum.currency === products.currency);
  const all = lowest(usable.filter((offer) => offer.allZones));
  const some = lowest(usable.filter((offer) => !offer.allZones));
  const missing = (minimum: Money): Money => ({ amount: Math.round((minimum.amount - products.amount) * 100) / 100, currency: minimum.currency });
  if (all && products.amount >= all.amount) return { kind: "reached" };
  if (some && products.amount >= some.amount) return all ? { kind: "reached_some_missing_all", missing: missing(all) } : { kind: "reached_some_zones" };
  if (all && (!some || all.amount <= some.amount)) return { kind: "missing", missing: missing(all) };
  return some ? { kind: "missing_some_zones", missing: missing(some) } : null;
}
