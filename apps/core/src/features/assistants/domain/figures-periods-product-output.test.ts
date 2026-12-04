import { describe, expect, test } from "vitest";
import { compareFigure, roundHalfUp, sharePercent } from "@core/src/features/assistants/domain/sales-figures";
import { resolveSalesPeriod } from "@core/src/features/assistants/domain/sales-period";
import {
  combinationOf, toAssistantProduct, toAssistantProductSummary, vocabularyMessage,
  type ProjectableActive, type ProjectableProduct, type ProjectableProductSummary, type ProjectableStorefront, type ProductProjectionContext,
} from "@core/src/features/assistants/domain/product-projection";

describe("sales figures", () => {
  test("rounds half away from zero and keeps the sign of the quotient", () => {
    expect(roundHalfUp(29, 2)).toBe(15);
    expect(roundHalfUp(-29, 2)).toBe(-15);
    expect(roundHalfUp(29, -2)).toBe(-15);
    expect(roundHalfUp(-29, -2)).toBe(15);
    expect(roundHalfUp(-1, 2)).toBe(-1);
    expect(roundHalfUp(-1, 3)).toBe(0);
    expect(roundHalfUp(0, 5)).toBe(0);
  });

  test("shares below half a percent are under one, at half a percent they round up, and an empty whole is zero", () => {
    expect(sharePercent(1, 201)).toEqual({ kind: "under_one" });
    expect(sharePercent(1, 200)).toEqual({ kind: "percent", value: 1 });
    expect(sharePercent(50, 100)).toEqual({ kind: "percent", value: 50 });
    expect(sharePercent(0, 100)).toEqual({ kind: "percent", value: 0 });
    expect(sharePercent(-1, 5)).toEqual({ kind: "percent", value: -20 });
    expect(sharePercent(0, 0)).toEqual({ kind: "percent", value: 0 });
    expect(sharePercent(3, 0)).toEqual({ kind: "percent", value: 0 });
  });

  test("compares figures by direction, difference and percent of the previous one", () => {
    expect(compareFigure(5, 5)).toEqual({ kind: "same" });
    expect(compareFigure(150, 100)).toEqual({ kind: "more", difference: 50, percent: 50 });
    expect(compareFigure(50, 100)).toEqual({ kind: "less", difference: 50, percent: 50 });
    expect(compareFigure(5, 0)).toEqual({ kind: "more", difference: 5, percent: null });
    expect(compareFigure(1001, 1000)).toEqual({ kind: "more", difference: 1, percent: "under_one" });
  });
});

describe("sales periods", () => {
  const today = "2026-10-20";
  test("defaults to the month so far, or to today when only the start is given", () => {
    expect(resolveSalesPeriod({}, today)).toEqual({ success: true, data: { from: "2026-10-01", through: today, cutToToday: false } });
    expect(resolveSalesPeriod({ desde: "2026-10-05" }, today)).toEqual({ success: true, data: { from: "2026-10-05", through: today, cutToToday: false } });
    expect(resolveSalesPeriod({ desde: "2026-10-05", hasta: "2026-10-10" }, today)).toEqual({ success: true, data: { from: "2026-10-05", through: "2026-10-10", cutToToday: false } });
    expect(resolveSalesPeriod({ desde: "2026-10-05", hasta: "2026-10-05" }, today)).toMatchObject({ success: true });
  });

  test("cuts an end date in the future to today and flags it", () => {
    expect(resolveSalesPeriod({ desde: "2026-10-05", hasta: "2026-12-31" }, today)).toEqual({ success: true, data: { from: "2026-10-05", through: today, cutToToday: true } });
    expect(resolveSalesPeriod({ desde: "2026-10-05", hasta: today }, today)).toEqual({ success: true, data: { from: "2026-10-05", through: today, cutToToday: false } });
  });

  test("refuses an end without a start, a reversed range, a start after today and a period over a year", () => {
    expect(resolveSalesPeriod({ hasta: "2026-10-05" }, today)).toEqual({ success: false, error: { kind: "only_through", message: "The final date needs an initial date" } });
    expect(resolveSalesPeriod({ desde: "2026-10-10", hasta: "2026-10-05" }, today)).toEqual({ success: false,
      error: { kind: "reversed", message: "The final date is before the initial date", from: "2026-10-10", through: "2026-10-05" } });
    expect(resolveSalesPeriod({ desde: "2026-10-25" }, today)).toEqual({ success: false,
      error: { kind: "from_after_today", message: "The initial date is after today", from: "2026-10-25", today } });
    expect(resolveSalesPeriod({ desde: "2025-10-20" }, today)).toMatchObject({ success: true });
    expect(resolveSalesPeriod({ desde: "2025-10-19" }, today)).toEqual({ success: false, error: { kind: "too_long", message: "The period is too long", maxDays: 366 } });
  });
});

const display = { money: (money: { amount: number; currency: string }) => `${money.currency} ${money.amount}`, date: () => "", dateTime: () => "", day: () => "" };
const context: ProductProjectionContext = { display, appLink: (id) => `app:${id}` };
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const some = (overrides: Partial<Extract<ProjectableActive, { kind: "some" }>> = {}): ProjectableActive => ({ kind: "some", minSalePrice: pen(40), hasDifferentPrices: false,
  totalStock: 5, soldOut: 0, low: 0, onlyLevel: null, sku: { kind: "several" }, ...overrides });

describe("product output", () => {
  test("projects a search item with its matching variants, their levels, shortened SKUs and how many more match", () => {
    const product: ProjectableProductSummary = { id: "p1", name: "Camisa", hidden: false, variantCount: 3, inactiveCount: 1, categories: ["Polos"],
      active: some({ hasDifferentPrices: true, totalStock: 5, soldOut: 1 }), customerLink: "https://t/c", matching: { total: 5, variants: [
        { values: ["M", "  "], sku: null, salePrice: pen(40), stock: 0, level: "sold_out" },
        { values: [], sku: "S".repeat(41), salePrice: pen(45), stock: 2, level: "low" },
        { values: ["L"], sku: "A", salePrice: pen(50), stock: 9, level: "available" }] } };
    expect(toAssistantProductSummary(product, context)).toEqual({
      id: "p1", nombre: "Camisa", sku: "Varias variantes", precio: "Desde PEN 40", stock: "Stock: 5 · 1 agotada", en_catalogo: "En el catálogo", variantes: "3 variantes, 1 desactivada",
      categorias: "Categorías: Polos", enlace: "app:p1", enlace_cliente: "https://t/c",
      variantes_coincidentes: [
        { combinacion: "M", sku: "Sin SKU", precio: "PEN 40", stock: 0, nivel: "Agotado" },
        { combinacion: "Sin opciones", sku: `${"S".repeat(39)}…`, precio: "PEN 45", stock: 2, nivel: "Stock bajo" },
        { combinacion: "L", sku: "A", precio: "PEN 50", stock: 9 }],
      mas_variantes: "y 2 variantes más: usa Ver producto",
    });
    const oneMore = { ...product, matching: { ...product.matching!, total: 4 } };
    expect(toAssistantProductSummary(oneMore, context).mas_variantes).toBe("y 1 variante más: usa Ver producto");
    expect(toAssistantProductSummary({ ...product, matching: { ...product.matching!, total: 3 } }, context)).not.toHaveProperty("mas_variantes");
  });

  test("projects a hidden product without active variants and keeps a name of exactly one hundred characters", () => {
    const product: ProjectableProductSummary = { id: "p2", name: "n".repeat(100), hidden: true, variantCount: 1, inactiveCount: 0, categories: [],
      active: { kind: "none", sku: { kind: "single", sku: null } }, customerLink: null, matching: null };
    expect(toAssistantProductSummary(product, context)).toEqual({ id: "p2", nombre: "n".repeat(100), sku: "Sin SKU", precio: "Sin variantes activas",
      en_catalogo: "No está en el catálogo: producto oculto y sin variantes activas", variantes: "1 variante", enlace: "app:p2" });
    expect(toAssistantProductSummary({ ...product, name: "n".repeat(101) }, context).nombre).toBe(`${"n".repeat(99)}…`);
  });

  const storefront: ProjectableStorefront = { currency: "PEN", catalog: { kind: "published", storeLink: "https://tienda.test" } };
  test("projects the full product with its trimmed description, level only on active variants and no purchase price placeholder", () => {
    const product: ProjectableProduct = { id: "p1", name: "Camisa", hidden: false, description: "  Hola  ", categories: [], options: [{ name: "Talla", values: ["M", "L"] }],
      active: some({ totalStock: 4, onlyLevel: "low" }), customerLink: null, variants: [
        { values: ["M"], sku: null, salePrice: pen(40), stock: 0, level: "sold_out", purchasePrice: null, isActive: true, searched: true },
        { values: ["L"], sku: "S1", salePrice: pen(40), stock: 4, level: "low", purchasePrice: pen(20), isActive: false, searched: false }] };
    expect(toAssistantProduct(product, storefront, context)).toEqual({
      catalogo: "Tu catálogo está publicado en https://tienda.test.", id: "p1", nombre: "Camisa", descripcion: "Hola", opciones: [{ nombre: "Talla", valores: ["M", "L"] }],
      en_catalogo: "En el catálogo", stock: "Stock: 4 · Stock bajo", enlace: "app:p1",
      variantes: [
        { combinacion: "M", sku: "Sin SKU", precio: "PEN 40", precio_compra: "Sin precio de compra", stock: 0, nivel: "Agotado", estado: "Activa", buscada_por_sku: true },
        { combinacion: "L", sku: "S1", precio: "PEN 40", precio_compra: "PEN 20", stock: 4, estado: "Desactivada" }],
    });
    expect(toAssistantProduct({ ...product, description: "   " }, storefront, context)).not.toHaveProperty("descripcion");
    expect(toAssistantProduct({ ...product, description: null, active: { kind: "none", sku: { kind: "several" } } }, storefront, context)).not.toHaveProperty("stock");
  });

  test("joins the present values of a combination and names a product without options", () => {
    expect(combinationOf(["M", "  ", "Azul"])).toBe("M / Azul");
    expect(combinationOf(["  "])).toBe("Sin opciones");
    expect(combinationOf(["c".repeat(50)])).toBe("c".repeat(50));
    expect(combinationOf(["c".repeat(51)])).toBe(`${"c".repeat(49)}…`);
  });

  test("lists the store vocabulary and mentions hidden values only when there are some", () => {
    const values = (count: number) => Array.from({ length: count }, (_, index) => `v${index}`);
    const message = (count: number) => vocabularyMessage({ kind: "unknown_value", written: "x", vocabulary: [{ name: "Talla", values: values(count) }] });
    expect(message(100)).toBe(`Tu tienda no tiene el valor "x". Valores de tu tienda: Talla: ${values(100).join(", ")}.`);
    expect(message(101)).toBe(`Tu tienda no tiene el valor "x". Valores de tu tienda: Talla: ${values(100).join(", ")} y 1 valor más.`);
    expect(message(102)).toContain(" y 2 valores más.");
  });
});
