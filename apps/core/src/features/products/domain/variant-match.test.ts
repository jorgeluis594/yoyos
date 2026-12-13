import { describe, expect, test } from "vitest";
import { matchVariantCombination } from "@core/src/features/products/domain/variant-match";
import { lNegro, mAzul, mNegro, shirts, simple } from "@core/src/features/products/application/variant-action-fixtures";
import type { OptionText, OptionValueId } from "@core/src/features/products/domain/product";

describe("match variant combination", () => {
  test("finds a variant by its values in any order ignoring case and accents", () => {
    const product = shirts();
    for (const text of ["M / Negro", "negro / m", " NÉGRO/ M ", "Talla: m / Color: negro", "color: Negro / talla: M"]) {
      expect(matchVariantCombination(product, text), text).toEqual({ success: true, data: expect.objectContaining({ id: mNegro }) });
    }
    expect(matchVariantCombination(product, "l / negro")).toEqual({ success: true, data: expect.objectContaining({ id: lNegro }) });
    expect(matchVariantCombination(product, "m / azul")).toEqual({ success: true, data: expect.objectContaining({ id: mAzul }) });
  });

  test("answers VARIANT_NOT_FOUND for a value or option that does not exist or a partial combination", () => {
    const product = shirts();
    for (const text of ["XL / Negro", "M / Verde", "Material: M / Negro", "M", "", "M / Negro / Azul", "M / / Negro"]) {
      expect(matchVariantCombination(product, text), text).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
    }
  });

  test("asks for the option when a value name is in two options", () => {
    const product = { ...shirts(), options: shirts().options.map((option, index) => index === 1
      ? { ...option, values: [{ id: "00000000-0000-4000-8000-000000000022" as OptionValueId, name: "M" as OptionText }, option.values[1]!] } : option) } as ReturnType<typeof shirts>;
    expect(matchVariantCombination(product, "M")).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_AMBIGUOUS" }) });
    expect(matchVariantCombination(product, "Talla: M")).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
    expect(matchVariantCombination(product, "Talla: M / Color: Azul")).toEqual({ success: true, data: expect.objectContaining({ id: mAzul }) });
  });

  test("a product without options has its only variant and no combination text", () => {
    const product = simple();
    expect(matchVariantCombination(product, null)).toEqual({ success: true, data: product.variants[0] });
    expect(matchVariantCombination(product, "M")).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
    expect(matchVariantCombination(shirts(), null)).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
  });

  test("finds a variant whose value contains a slash, as Ver producto shows it, in any order and with its option", () => {
    const base = shirts();
    const product = { ...base, options: [
      { ...base.options[0]!, values: [{ id: base.options[0]!.values[0]!.id, name: "10/12" as OptionText }, { id: base.options[0]!.values[1]!.id, name: "4/6" as OptionText }] },
      base.options[1]!,
    ] } as unknown as ReturnType<typeof shirts>;
    for (const text of ["10/12 / Negro", "Negro/10 / 12", "negro / 10/12", "10 / 12 / Negro", "Talla: 10/12 / Color: Negro"]) {
      expect(matchVariantCombination(product, text), text).toEqual({ success: true, data: expect.objectContaining({ id: mNegro }) });
    }
    expect(matchVariantCombination(product, "4/6 / Negro")).toEqual({ success: true, data: expect.objectContaining({ id: lNegro }) });
    expect(matchVariantCombination(product, "10 / Negro")).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
  });
});
