import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { ImageLookupError } from "@core/src/shared/images/application/images";
import { saveProduct, type SaveProductDependencies, type SaveProductError, type SaveProductInput } from "@core/src/features/products/application/save-product";
import type { ProductStructureChange } from "@core/src/features/products/domain/product-structure";
import type { ImageId, OptionId, OptionText, OptionValueId, Product, ProductId, ProductPhotos, VariantId } from "@core/src/features/products/domain/product";

const access = { companyId: "00000000-0000-4000-8000-0000000000c1" as CompanyId, userId: "00000000-0000-4000-8000-0000000000b1" as UserId };
const productId = "00000000-0000-4000-8000-0000000000a1" as ProductId;
const talla = { id: "o-talla" as OptionId, name: "Talla" as OptionText, values: [{ id: "v-m" as OptionValueId, name: "M" as OptionText }, { id: "v-l" as OptionValueId, name: "L" as OptionText }] as Product["options"][number]["values"] };

function variant(id: string, size: string, sku?: string): Product["variants"][number] {
  return { id: id as VariantId, productId, combination: { [talla.id]: size as OptionValueId }, ...(sku ? { sku } : {}), salePrice: { amount: 10, currency: "PEN" }, volumePrices: [], photoId: null,
    qrCode: `qr-${id}`, status: "active", stock: { variantId: id as VariantId, quantity: 0 } };
}

const image = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as ImageId;
const photos = (...ids: ImageId[]) => ids as unknown as ProductPhotos;

const stored: Product = { id: productId, name: "Polo", photoIds: photos(), currency: "PEN", qrCode: "q", status: "active", hidden: false, createdAt: new Date(0), updatedAt: new Date(0), structureVersion: 3,
  options: [talla], variants: [variant("a", "v-m", "SKU-A"), variant("b", "v-l")] };

const unchanged = (): SaveProductInput => ({
  productId, warehouseId: null, structureVersion: 3, name: "Polo", description: null,
  options: [{ id: talla.id, name: "Talla", values: talla.values.map((value) => ({ id: value.id, name: value.name })) }],
  variants: [{ id: "a" as VariantId, sku: "SKU-A", salePrice: 10, purchasePrice: null }, { id: "b" as VariantId, sku: null, salePrice: 10, purchasePrice: null }],
  newVariants: [], deletedVariantIds: [],
});

function setup(options: Readonly<{ product?: Product | null; skuOwners?: ReadonlyMap<string, VariantId>; foreign?: ReadonlySet<string>; images?: Result<ReadonlySet<ImageId>, ImageLookupError>; known?: readonly ImageId[]; ordered?: ReadonlySet<VariantId>; applyFails?: SaveProductError; otherOffered?: boolean }> = {}) {
  const applied: ProductStructureChange[] = [];
  const order: string[] = [];
  const stockWrites: unknown[] = [];
  const published: ProductId[] = [];
  const appearance: ProductId[] = [];
  const saved: unknown[] = [];
  const rejected: SaveProductError[] = [];
  const skuLookups: (readonly string[])[] = [];
  const imageLookups: (readonly ImageId[])[] = [];
  const offeredLookups: [ProductId, string][] = [];
  let counter = 0;
  const deps: SaveProductDependencies = {
    transaction: async (_companyId, work) => work(),
    lockProduct: async () => ok(options.product === undefined ? stored : options.product),
    findOrderedVariantIds: async () => ok(options.ordered ?? new Set()),
    findSkuOwners: async (skus) => { skuLookups.push(skus); return ok(options.skuOwners ?? new Map()); },
    findForeignOptionIds: async () => ok(options.foreign ?? new Set()),
    findCategoriesForAssignment: async () => ok({ byId: new Map(), byNormalizedName: new Map(), companyCount: 0 }),
    insertCategories: async (rows) => ok(rows.map((row) => ({ id: row.id, name: row.name }))),
    replaceProductCategories: async () => ok(undefined),
    findImages: async (ids) => { imageLookups.push(ids); return options.images ?? ok(new Set(options.known ?? ids)); },
    hasOtherOfferedProduct: async (id, currency) => { offeredLookups.push([id, currency]); return ok(options.otherOffered ?? true); },
    applyStructureChange: async (change) => { if (options.applyFails) return err(options.applyFails); order.push("structure"); applied.push(change); return ok(null); },
    setVariantStock: async (input) => { order.push("stock"); stockWrites.push(input); return ok(undefined); },
    reload: async (id) => ok({ product: { ...(options.product ?? stored), id }, orderedVariantIds: new Set<VariantId>(), categories: [], photos: [] }),
    newId: () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
    clock: () => new Date("2026-10-26T00:00:00.000Z"),
    publishProductPhotosAdded: async (id) => { published.push(id); return ok(undefined); },
    publishProductAppearanceChanged: async (id) => { appearance.push(id); return ok(undefined); },
    observe: { saved: (summary) => saved.push(summary), rejected: ({ error }) => rejected.push(error) },
  };
  return { deps, order, stockWrites, applied, published, appearance, saved, rejected, skuLookups, imageLookups, offeredLookups };
}

describe("save product", () => {
  test("rejects a save with a stale structure version and writes nothing", async () => {
    const context = setup();
    const result = await saveProduct({ ...unchanged(), structureVersion: 2, name: "Otro" }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "PRODUCT_CHANGED" } });
    expect(context.applied).toEqual([]);
    expect(context.rejected.map((error) => error.code)).toEqual(["PRODUCT_CHANGED"]);
  });

  test("answers PRODUCT_NOT_FOUND for a product of another company or a missing one", async () => {
    const context = setup({ product: null });
    expect(await saveProduct(unchanged(), access, context.deps)).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  });

  test("returns the product unchanged without writing when nothing changed", async () => {
    const context = setup();
    const result = await saveProduct(unchanged(), access, context.deps);
    expect(result.success).toBe(true);
    expect(context.applied).toEqual([]);
    expect(context.published).toEqual([]);
    expect(context.saved).toEqual([]);
    expect(context.skuLookups).toEqual([]);
  });

  test("writes the plan once with the clock, bumps the version for a structural change and logs the counts", async () => {
    const context = setup();
    const input = { ...unchanged(), name: "Polo básico", newVariants: [], deletedVariantIds: ["b" as VariantId],
      options: [{ id: talla.id, name: "Talla", values: [{ id: "v-m", name: "M" }] }], variants: unchanged().variants.slice(0, 1) };
    expect(await saveProduct(input, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied).toHaveLength(1);
    expect(context.applied[0].product).toEqual({ name: "Polo básico", updatedAt: new Date("2026-10-26T00:00:00.000Z"), structureVersion: 4 });
    expect(context.applied[0].deleteVariantIds).toEqual(["b"]);
    expect(context.saved).toEqual([{ productId, structureVersion: 4, optionCount: 1, variantCount: 1, createdVariants: 0, updatedVariants: 0, stockChanges: 0, deletedVariants: 1, rekeyedVariants: 0, removedValues: 1, photoCount: 0, photosChanged: false, variantPhotosChosen: 0, variantPhotosCleared: 0, hiddenChanged: false, hidden: false, hidLastOffered: false, volumePriceVariants: 0, categoriesChanged: false, categoryCount: 0, createdCategories: 0 }]);
  });

  test("writes saved-variant stock through setVariantStock after the structure change", async () => {
    const context = setup();
    const input = { ...unchanged(), variants: [{ id: "a" as VariantId, sku: "SKU-A", salePrice: 10, purchasePrice: null, stock: 4 }, { id: "b" as VariantId, sku: null, salePrice: 10, purchasePrice: null, stock: 0 }] };
    expect(await saveProduct(input, access, context.deps)).toMatchObject({ success: true });
    expect(context.order).toEqual(["structure", "stock"]);
    expect(context.stockWrites).toEqual([{ warehouseId: null, counts: [{ variantId: "a", stock: 4 }] }]);
    expect(context.applied[0].variantFieldChanges).toEqual([]);
    expect(context.saved).toMatchObject([{ stockChanges: 1, updatedVariants: 0 }]);
  });

  test("reports duplicate SKUs of two new variants on both rows", async () => {
    const context = setup();
    const input = { ...unchanged(), newVariants: [{ values: ["v-m"], sku: "dup", salePrice: 1 }, { values: ["v-l"], sku: " DUP", salePrice: 1 }] };
    const result = await saveProduct(input, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
    if (result.success || result.error.code !== "VALIDATION_ERROR") return;
    expect(result.error.issues.filter((issue) => issue.reason === "DUPLICATE_SKU").map((issue) => issue.scope === "newVariant" ? issue.index : -1)).toEqual([0, 1]);
    expect(context.applied).toEqual([]);
  });

  test("reports a SKU used by another product of the company", async () => {
    const context = setup({ skuOwners: new Map([["taken", "other-variant" as VariantId]]) });
    const input = { ...unchanged(), variants: [{ id: "a" as VariantId, sku: "SKU-A", salePrice: 10, purchasePrice: null }, { id: "b" as VariantId, sku: "Taken ", salePrice: 10, purchasePrice: null }] };
    const result = await saveProduct(input, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [{ scope: "variant", variantId: "b", field: "sku", reason: "DUPLICATE_SKU" }] } });
    expect(context.skuLookups).toEqual([["taken"]]);
  });

  test("lets two variants of the product swap SKUs and skips the lookup of SKUs they already hold", async () => {
    const withSkus = { ...stored, variants: [variant("a", "v-m", "SKU-A"), variant("b", "v-l", "SKU-B")] as unknown as Product["variants"] };
    const context = setup({ product: withSkus, skuOwners: new Map([["sku-a", "a" as VariantId], ["sku-b", "b" as VariantId]]) });
    const input = { ...unchanged(), variants: [{ id: "a" as VariantId, sku: "SKU-B", salePrice: 10, purchasePrice: null }, { id: "b" as VariantId, sku: "SKU-A", salePrice: 10, purchasePrice: null }] };
    expect(await saveProduct(input, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied[0].variantFieldChanges).toEqual([{ id: "a", sku: "SKU-B" }, { id: "b", sku: "SKU-A" }]);
  });

  test("reports a SKU held by a saved variant the form did not list", async () => {
    const context = setup({ skuOwners: new Map([["sku-a", "a" as VariantId]]) });
    const input = { ...unchanged(), variants: unchanged().variants.slice(1), newVariants: [], deletedVariantIds: [] as VariantId[] };
    expect(await saveProduct({ ...input, variants: [{ id: "b" as VariantId, sku: "sku-a", salePrice: 10, purchasePrice: null }] }, access, context.deps))
      .toMatchObject({ success: false, error: { issues: [{ scope: "variant", variantId: "b", reason: "DUPLICATE_SKU" }] } });
  });

  test("reports option and value ids that belong to another product together with the other issues", async () => {
    const context = setup({ foreign: new Set(["o-new", "v-new"]) });
    const input = { ...unchanged(), name: " ", options: [...unchanged().options, { id: "o-new", name: "Color", values: [{ id: "v-new", name: "Rojo" }], valueForExistingVariants: "v-new" }] };
    const result = await saveProduct(input, access, context.deps);
    if (result.success || result.error.code !== "VALIDATION_ERROR") throw new Error("Expected a validation error");
    expect(result.error.issues.map((issue) => `${issue.scope}:${issue.reason}`).sort()).toEqual(["option:ID_CONFLICT", "product:REQUIRED", "value:ID_CONFLICT"]);
  });

  test("a save without photoIds leaves the stored photos untouched", async () => {
    const context = setup({ product: { ...stored, photoIds: photos(image(1), image(2)) } });
    expect(await saveProduct({ ...unchanged(), name: "Otro" }, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied[0].photos).toBeUndefined();
    expect(context.imageLookups).toEqual([]);
    expect(context.published).toEqual([]);
  });

  test("a save with the same photos in the same order is not a photo change", async () => {
    const context = setup({ product: { ...stored, photoIds: photos(image(1), image(2)) } });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(1), image(2)] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied).toEqual([]);
    expect(context.imageLookups).toEqual([]);
    expect(context.published).toEqual([]);
  });

  test("a save that moves the third photo first stores it as primary without raising the structure version", async () => {
    const context = setup({ product: { ...stored, photoIds: photos(image(1), image(2), image(3)) } });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(3), image(1), image(2)] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied).toHaveLength(1);
    expect(context.applied[0].photos).toEqual([image(3), image(1), image(2)]);
    expect(context.applied[0].product).toEqual({ updatedAt: new Date("2026-10-26T00:00:00.000Z") });
    expect(context.imageLookups).toEqual([]);
    expect(context.published).toEqual([]);
    expect(context.saved).toEqual([expect.objectContaining({ structureVersion: 3, photoCount: 3, photosChanged: true })]);
  });

  test("a save that only removes photos publishes nothing", async () => {
    const context = setup({ product: { ...stored, photoIds: photos(image(1), image(2)) } });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(2)] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied[0].photos).toEqual([image(2)]);
    expect(await saveProduct({ ...unchanged(), photoIds: [] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied[1].photos).toEqual([]);
    expect(context.published).toEqual([]);
  });

  test("a save that adds a photo publishes product_photos_added after commit and only looks up the new ids", async () => {
    const context = setup({ product: { ...stored, photoIds: photos(image(1)) } });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(1), image(2)] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.imageLookups).toEqual([[image(2)]]);
    expect(context.published).toEqual([productId]);
  });

  test("publishes the appearance event when the name changes or the photo order changes", async () => {
    const renamed = setup();
    await saveProduct({ ...unchanged(), name: "Polo rojo" }, access, renamed.deps);
    expect(renamed.appearance).toEqual([productId]);
    const added = setup({ product: { ...stored, photoIds: photos(image(1)) } });
    await saveProduct({ ...unchanged(), photoIds: [image(1), image(2)] }, access, added.deps);
    expect(added.appearance).toEqual([productId]);
    const reordered = setup({ product: { ...stored, photoIds: photos(image(1), image(2)) } });
    await saveProduct({ ...unchanged(), photoIds: [image(2), image(1)] }, access, reordered.deps);
    expect(reordered.appearance).toEqual([productId]);
    const removed = setup({ product: { ...stored, photoIds: photos(image(1), image(2)) } });
    await saveProduct({ ...unchanged(), photoIds: [image(1)] }, access, removed.deps);
    expect(removed.appearance).toEqual([productId]);
  });

  test("does not publish the appearance event when only the price, stock, categories or hidden flag change", async () => {
    const kept = photos(image(1), image(2));
    const context = setup({ product: { ...stored, photoIds: kept } });
    const priced = { ...unchanged(), variants: [{ id: "a" as VariantId, sku: "SKU-A", salePrice: 25, purchasePrice: null }, { id: "b" as VariantId, sku: null, salePrice: 10, purchasePrice: null }] };
    expect(await saveProduct(priced, access, context.deps)).toMatchObject({ success: true });
    expect(await saveProduct({ ...unchanged(), hidden: true, photoIds: [...kept] }, access, context.deps)).toMatchObject({ success: true });
    expect(await saveProduct({ ...unchanged(), photoIds: [...kept] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.appearance).toEqual([]);
  });

  test("a save that is rejected publishes no appearance event", async () => {
    const context = setup({ product: null });
    expect(await saveProduct({ ...unchanged(), name: "Otro" }, access, context.deps)).toMatchObject({ success: false });
    expect(context.appearance).toEqual([]);
  });

  test("a save with thirteen photos is rejected and writes nothing", async () => {
    const context = setup();
    const result = await saveProduct({ ...unchanged(), name: " ", photoIds: Array.from({ length: 13 }, (_, index) => image(index + 1)) }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
    if (!result.success && result.error.code === "VALIDATION_ERROR") expect(result.error.issues.map((issue) => issue.reason).sort()).toEqual(["REQUIRED", "TOO_MANY_PHOTOS"]);
    expect(context.applied).toEqual([]);
    expect(context.imageLookups).toEqual([]);
  });

  test("reports a removed chosen photo together with other plan issues", async () => {
    const chosen = { ...stored, photoIds: photos(image(1), image(2)), variants: stored.variants.map((item) => ({ ...item, photoId: image(2) })) as unknown as Product["variants"] };
    const context = setup({ product: chosen });
    const result = await saveProduct({ ...unchanged(), name: " ", photoIds: [image(1)], variants: unchanged().variants.map((item, index) => index === 0 ? { ...item, photoId: image(2) } : item) }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
    if (!result.success && result.error.code === "VALIDATION_ERROR") {
      expect(result.error.issues.map((issue) => `${issue.scope}:${issue.reason}`).sort()).toEqual(["product:REQUIRED", "variant:PHOTO_NOT_FOUND"]);
    }
    expect(context.applied).toEqual([]);
  });

  test("a save that removes a photo clears the choices that pointed to it and logs them", async () => {
    const chosen = { ...stored, photoIds: photos(image(1), image(2)), variants: stored.variants.map((item, index) => ({ ...item, photoId: index === 0 ? image(2) : image(1) })) as unknown as Product["variants"] };
    const context = setup({ product: chosen });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(1)] }, access, context.deps)).toMatchObject({ success: true });
    expect(context.applied[0].variantFieldChanges).toEqual([{ id: "a", photoId: null }]);
    expect(context.saved).toEqual([expect.objectContaining({ variantPhotosChosen: 0, variantPhotosCleared: 1 })]);
    const choosing = setup({ product: { ...chosen, photoIds: photos(image(1), image(2), image(3)) } });
    expect(await saveProduct({ ...unchanged(), variants: unchanged().variants.map((item, index) => index === 1 ? { ...item, photoId: image(3) } : item) }, access, choosing.deps)).toMatchObject({ success: true });
    expect(choosing.saved).toEqual([expect.objectContaining({ variantPhotosChosen: 1, variantPhotosCleared: 0 })]);
  });

  test("a repeated photo and a photo of another company are reported with their index and nothing is written", async () => {
    const repeated = setup();
    expect(await saveProduct({ ...unchanged(), photoIds: [image(1), image(1)] }, access, repeated.deps))
      .toMatchObject({ success: false, error: { issues: [{ scope: "photo", index: 1, reason: "DUPLICATE_PHOTO" }] } });
    const foreign = setup({ product: { ...stored, photoIds: photos(image(1)) }, known: [] });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(1), image(2)] }, access, foreign.deps))
      .toMatchObject({ success: false, error: { issues: [{ scope: "photo", field: "photoIds", index: 1, reason: "PHOTO_NOT_FOUND" }] } });
    expect(repeated.applied).toEqual([]);
    expect(foreign.applied).toEqual([]);
  });

  test("a photo of another company is reported together with the other plan issues, and nothing is written", async () => {
    const context = setup({ product: { ...stored, photoIds: photos(image(1)) }, known: [] });
    const result = await saveProduct({ ...unchanged(), name: " ", photoIds: [image(1), image(2)] }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
    if (!result.success && result.error.code === "VALIDATION_ERROR") {
      expect(result.error.issues.map((issue) => `${issue.scope}:${issue.reason}`).sort()).toEqual(["photo:PHOTO_NOT_FOUND", "product:REQUIRED"]);
      expect(result.error.issues).toContainEqual(expect.objectContaining({ scope: "photo", index: 1 }));
    }
    expect(context.imageLookups).toEqual([[image(2)]]);
    expect(context.applied).toEqual([]);
  });

  test("preserves a photo lookup failure without writing", async () => {
    const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "database down" };
    const context = setup({ images: err(failure) });
    expect(await saveProduct({ ...unchanged(), photoIds: [image(1)] }, access, context.deps)).toEqual(err(failure));
    expect(context.applied).toEqual([]);
  });

  test("passes the persistence rejection through and reports it as rejected", async () => {
    const context = setup({ applyFails: { code: "VARIANT_HAS_ORDERS", message: "Variant has orders" } });
    const result = await saveProduct({ ...unchanged(), name: "Otro" }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VARIANT_HAS_ORDERS" } });
    expect(context.saved).toEqual([]);
    expect(context.published).toEqual([]);
  });

  describe("visibility", () => {
    const hiding = (): SaveProductInput => ({ ...unchanged(), hidden: true });
    const withoutVariants = (product: Product): Product => ({ ...product, variants: product.variants.map((item) => ({ ...item, status: "inactive" as const })) as unknown as Product["variants"] });

    test("hiding the last offered product reports that it withdrew the last offered product", async () => {
      const context = setup({ otherOffered: false });
      const result = await saveProduct(hiding(), access, context.deps);
      expect(result).toMatchObject({ success: true, data: { hidLastOffered: true } });
      expect(context.applied[0].product).toMatchObject({ hidden: true });
      expect(context.offeredLookups).toEqual([[productId, "PEN"]]);
      expect(context.saved).toEqual([expect.objectContaining({ hiddenChanged: true, hidden: true, hidLastOffered: true })]);
    });

    test("hiding a product while another is offered does not report it", async () => {
      const result = await saveProduct(hiding(), access, setup({ otherOffered: true }).deps);
      expect(result).toMatchObject({ success: true, data: { hidLastOffered: false } });
    });

    test("hiding a product without active variants does not report it", async () => {
      const context = setup({ product: withoutVariants(stored), otherOffered: false });
      expect(await saveProduct(hiding(), access, context.deps)).toMatchObject({ success: true, data: { hidLastOffered: false } });
      expect(context.offeredLookups).toEqual([]);
    });

    test("deleting the last active variants of the last offered product does not report it", async () => {
      const context = setup({ otherOffered: false });
      const input: SaveProductInput = { ...unchanged(), variants: [], deletedVariantIds: ["a" as VariantId, "b" as VariantId], newVariants: [{ values: ["v-m"], salePrice: 10 }], options: unchanged().options };
      const result = await saveProduct(input, access, context.deps);
      expect(result).toMatchObject({ success: true, data: { hidLastOffered: false } });
      expect(context.offeredLookups).toEqual([]);
    });

    test("saving an already hidden product does not report it", async () => {
      const context = setup({ product: { ...stored, hidden: true }, otherOffered: false });
      expect(await saveProduct(hiding(), access, context.deps)).toMatchObject({ success: true, data: { hidLastOffered: false } });
      expect(context.applied).toEqual([]);
      expect(context.offeredLookups).toEqual([]);
    });

    test("a save that does not send visibility keeps a product hidden by another device", async () => {
      const context = setup({ product: { ...stored, hidden: true } });
      const result = await saveProduct({ ...unchanged(), name: "Otro" }, access, context.deps);
      expect(result).toMatchObject({ success: true, data: { hidLastOffered: false } });
      expect(context.applied[0].product.hidden).toBeUndefined();
    });
  });
});

describe("save product volume prices", () => {
  const tiers = [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }];
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const withTiers = (id: string): Product => ({ ...stored, variants: stored.variants.map((item) => item.id === id
    ? { ...item, volumePrices: tiers.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) })) } : item) as unknown as Product["variants"] });
  const request = (rows: Record<string, readonly { minQuantity: number; unitPrice: number }[] | undefined>, prices: Record<string, number> = {}): SaveProductInput => ({
    ...unchanged(), variants: unchanged().variants.map((item) => ({ ...item, salePrice: prices[item.id] ?? item.salePrice, ...rows[item.id] === undefined ? {} : { volumePrices: rows[item.id] } })) });

  test("plans the replacement only for variants whose tiers changed", async () => {
    const context = setup({ product: withTiers("a") });
    const result = await saveProduct(request({ a: [...tiers].reverse(), b: tiers }), access, context.deps);
    expect(result.success).toBe(true);
    expect(context.applied).toHaveLength(1);
    expect([...context.applied[0].volumePrices.replace]).toEqual([["b", tiers.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) }))]]);
    expect(context.saved).toEqual([expect.objectContaining({ volumePriceVariants: 1 })]);
  });

  test("a save that sends the stored tiers writes nothing", async () => {
    const context = setup({ product: withTiers("a") });
    expect((await saveProduct(request({ a: tiers }), access, context.deps)).success).toBe(true);
    expect(context.applied).toEqual([]);
  });

  test("an empty list replaces the stored tiers with nothing", async () => {
    const context = setup({ product: withTiers("a") });
    await saveProduct(request({ a: [] }), access, context.deps);
    expect([...context.applied[0].volumePrices.replace]).toEqual([["a", []]]);
  });

  test("refuses the whole save when one variant has an invalid tier and writes nothing", async () => {
    const context = setup();
    const result = await saveProduct({ ...request({ b: [{ minQuantity: 10, unitPrice: 10 }] }), name: "Otro" }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: "b", field: "volumePrices", tierIndex: 0, reason: "NOT_BELOW_SALE_PRICE" })] } });
    expect(context.applied).toEqual([]);
    expect(context.stockWrites).toEqual([]);
  });

  test("a sale price at or below a stored tier refuses the save, and the same request lowering the tiers saves", async () => {
    const context = setup({ product: withTiers("a") });
    const refused = await saveProduct(request({}, { a: 7 }), access, context.deps);
    expect(refused).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: "a", field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 8, minQuantity: 10 })] } });
    const saved = await saveProduct(request({ a: [{ minQuantity: 10, unitPrice: 6 }] }, { a: 7 }), access, context.deps);
    expect(saved.success).toBe(true);
    expect(context.applied).toHaveLength(1);
  });

  test("new variants with tiers carry them in the replacement under their new ids", async () => {
    const context = setup();
    const request2: SaveProductInput = { ...unchanged(), options: [{ id: talla.id, name: "Talla", values: [...talla.values.map((value) => ({ id: value.id, name: value.name })), { id: "v-xl", name: "XL" }] }],
      newVariants: [{ values: ["v-xl"], salePrice: 10, volumePrices: tiers }] };
    expect((await saveProduct(request2, access, context.deps)).success).toBe(true);
    const [change] = context.applied;
    expect(change.insertVariants).toHaveLength(1);
    expect([...change.volumePrices.replace.keys()]).toEqual([change.insertVariants[0].id]);
  });

  test("a new variant with a tier not below its sale price is refused on the new row", async () => {
    const context = setup();
    const request2: SaveProductInput = { ...unchanged(), options: [{ id: talla.id, name: "Talla", values: [...talla.values.map((value) => ({ id: value.id, name: value.name })), { id: "v-xl", name: "XL" }] }],
      newVariants: [{ values: ["v-xl"], salePrice: 10, volumePrices: [{ minQuantity: 10, unitPrice: 12 }] }] };
    const result = await saveProduct(request2, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { issues: [expect.objectContaining({ scope: "newVariant", index: 0, field: "volumePrices", tierIndex: 0, reason: "NOT_BELOW_SALE_PRICE" })] } });
  });

  describe("categories", () => {
    const polos = { id: "00000000-0000-4000-8000-0000000000d1" as never, name: "Polos" as never };
    const finder = async () => ok({ byId: new Map([[polos.id, polos]]), byNormalizedName: new Map([["polos" as never, polos]]), companyCount: 1 });

    test("a save without categories leaves them untouched and writes no assignment", async () => {
      const context = setup();
      const replaced: unknown[] = [];
      const result = await saveProduct({ ...unchanged(), name: "Otro" }, access, { ...context.deps, replaceProductCategories: async (...args) => { replaced.push(args); return ok(undefined); } });
      expect(result.success).toBe(true);
      expect(replaced).toEqual([]);
    });

    test("a save with categories replaces the stored list after the structure write and reports it", async () => {
      const context = setup();
      const replaced: unknown[] = [];
      const deps = { ...context.deps, findCategoriesForAssignment: finder, replaceProductCategories: async (...args: unknown[]) => { context.order.push("categories"); replaced.push(args); return ok(undefined); } };
      const result = await saveProduct({ ...unchanged(), name: "Otro", categories: [{ kind: "named", name: "polos" as never }, { kind: "named", name: "Liquidación" as never }] }, access, deps);
      expect(result.success).toBe(true);
      expect(context.order).toEqual(["structure", "stock", "categories"]);
      expect(replaced).toEqual([[productId, [polos.id, "00000000-0000-4000-8000-000000000001"]]]);
      expect(context.saved).toEqual([expect.objectContaining({ categoriesChanged: true, createdCategories: 1 })]);
    });

    test("category issues are returned together with the other issues and nothing is written", async () => {
      const context = setup();
      const inserts: unknown[] = [];
      const deps = { ...context.deps, findCategoriesForAssignment: finder, insertCategories: async (rows: readonly unknown[]) => { inserts.push(rows); return ok([]); }, replaceProductCategories: async () => { throw new Error("must not write"); } };
      const named = Array.from({ length: 11 }, (_, index) => ({ kind: "named" as const, name: `Nueva ${index}` as never }));
      const result = await saveProduct({ ...unchanged(), name: " ", categories: named }, access, deps);
      expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
      if (!result.success && result.error.code === "VALIDATION_ERROR") expect(result.error.issues.map((issue) => issue.reason)).toEqual(expect.arrayContaining(["REQUIRED", "TOO_MANY_CATEGORIES"]));
      expect(inserts).toEqual([]);
      expect(context.applied).toEqual([]);
    });

    test("a categories-only save writes the list without a structure write", async () => {
      const context = setup();
      const replaced: unknown[] = [];
      const result = await saveProduct({ ...unchanged(), categories: [{ kind: "existing", id: polos.id }] }, access, { ...context.deps, findCategoriesForAssignment: finder, replaceProductCategories: async (...args: unknown[]) => { replaced.push(args); return ok(undefined); } });
      expect(result.success).toBe(true);
      expect(context.applied).toEqual([]);
      expect(replaced).toEqual([[productId, [polos.id]]]);
    });
  });
});
