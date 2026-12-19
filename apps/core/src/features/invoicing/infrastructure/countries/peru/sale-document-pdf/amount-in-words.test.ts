import { describe, expect, test } from "vitest";
import { amountInWords } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/amount-in-words";

describe("amountInWords", () => {
  test("writes 89.00 as «ochenta y nueve con 00/100 soles»", () => {
    expect(amountInWords(89)).toBe("ochenta y nueve con 00/100 soles");
  });
  test("writes amounts with thousands and cents in words", () => {
    expect(amountInWords(1234.5)).toBe("mil doscientos treinta y cuatro con 50/100 soles");
    expect(amountInWords(21_000)).toBe("veintiún mil con 00/100 soles");
    expect(amountInWords(100)).toBe("cien con 00/100 soles");
    expect(amountInWords(101.07)).toBe("ciento uno con 07/100 soles");
    expect(amountInWords(1_000_000)).toBe("un millón con 00/100 soles");
    expect(amountInWords(2_500_321.99)).toBe("dos millones quinientos mil trescientos veintiuno con 99/100 soles");
    expect(amountInWords(0.5)).toBe("cero con 50/100 soles");
  });
});
