import { describe, expect, test } from "vitest";
import { countries } from "@shared/country";
import { buyerLanguageForCountry } from "@core/src/features/orders/infrastructure/countries/buyer-language";

describe("buyerLanguageForCountry", () => {
  test("buyerLanguageOf returns Portuguese only for Brazil", () => {
    for (const country of countries) expect(buyerLanguageForCountry(country)).toBe(country === "BR" ? "pt" : "es");
  });
});
