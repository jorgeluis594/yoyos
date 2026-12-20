import type { Country } from "@shared/country";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";

/** The language of what a business writes to its buyers: Portuguese for Brazil, Spanish everywhere else. Never the seller's interface language. */
export function buyerLanguageForCountry(country: Country): BuyerLanguage {
  return country === "BR" ? "pt" : "es";
}
