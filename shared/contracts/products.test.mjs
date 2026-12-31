import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createProductRequestSchema, productApiIssueSchema, updateVariantRequestSchema, normalizeOptionText, productApiErrorCodeSchema, productDetailResponseSchema,
  productCategoryListResponseSchema, productIssueReasonSchema, productListResponseSchema, productOptionLimits, productPhotoLimits, saveProductRequestSchema, saveProductResponseSchema,
} from "./products.ts";
import { apiErrorCodeSchema } from "./registration.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = { amount: 10, currency: "PEN" };
const detail = () => ({
  product: {
    id: id(1), name: "Polo", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(2), createdAt: "2026-10-26T10:00:00.000Z", updatedAt: "2026-10-26T10:00:00.000Z",
    structureVersion: 1, categories: [],
    options: [{ id: id(10), name: "Talla", values: [{ id: id(11), name: "S" }, { id: id(12), name: "M" }] }],
    variants: [
      { id: id(20), combination: [{ optionId: id(10), valueId: id(11) }], sku: null, salePrice: money, purchasePrice: null, volumePrices: [], qrCode: id(21), status: "active", stock: 3, hasOrders: false, photoId: null },
      { id: id(22), combination: [{ optionId: id(10), valueId: id(12) }], sku: "P-M", salePrice: money, purchasePrice: money, volumePrices: [], qrCode: id(23), status: "inactive", stock: 0, hasOrders: true, photoId: null },
    ],
  },
});

test("the product detail is valid with and without QR values", () => {
  assert.ok(productDetailResponseSchema.safeParse(detail()).success);
  const body = detail();
  delete body.product.qrCode;
  for (const variant of body.product.variants) delete variant.qrCode;
  const parsed = productDetailResponseSchema.safeParse(body);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
});

test("product detail schema accepts unknown fields on options, values and variants", () => {
  const body = detail();
  body.product.options[0].color = "red";
  body.product.options[0].values[0].photo = "x";
  body.product.variants[0].future = true;
  body.product.variants[1].status = "archived";
  body.product.newField = 1;
  const parsed = productDetailResponseSchema.safeParse(body);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
  assert.equal(parsed.data.product.variants[1].status, "archived");
});

test("product detail schema rejects a variant whose combination misses an option", () => {
  const body = detail();
  body.product.variants[0].combination = [];
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
  const foreign = detail();
  foreign.product.variants[0].combination = [{ optionId: id(10), valueId: id(99) }];
  assert.equal(productDetailResponseSchema.safeParse(foreign).success, false);
  const repeated = detail();
  repeated.product.options[0].values[1].id = id(11);
  assert.equal(productDetailResponseSchema.safeParse(repeated).success, false);
});

test("product detail schema takes ordered photos, at most the limit and none repeated", () => {
  const photo = (n) => ({ id: id(n), url: `https://img.test/${n}.jpg` });
  const body = detail();
  body.product.photos = [photo(30), photo(31)];
  assert.deepEqual(productDetailResponseSchema.parse(body).product.photos.map((item) => item.id), [id(30), id(31)]);
  body.product.photos = [photo(30), photo(30)];
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
  body.product.photos = Array.from({ length: productPhotoLimits.maxPhotos + 1 }, (_, index) => photo(40 + index));
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
});

test("product detail schema keeps the currency and ownership checks", () => {
  const currency = detail();
  currency.product.variants[0].salePrice = { amount: 1, currency: "USD" };
  assert.equal(productDetailResponseSchema.safeParse(currency).success, false);
});

test("a product without options is one variant with an empty combination", () => {
  const body = detail();
  body.product.options = [];
  body.product.variants = [{ ...body.product.variants[0], combination: [] }];
  assert.ok(productDetailResponseSchema.safeParse(body).success);
});

test("create request is strict and takes ordered options with variants that reference value ids", () => {
  const request = {
    id: id(1), name: "Polo", description: null, photoIds: [], hidden: false, currency: "PEN",
    options: [{ id: id(10), name: "Talla", values: [{ id: id(11), name: "S" }] }],
    variants: [{ values: [id(11)], sku: null, salePrice: 10, purchasePrice: null, initialStock: 0 }],
  };
  assert.ok(createProductRequestSchema.safeParse(request).success);
  assert.equal(createProductRequestSchema.safeParse({ ...request, companyId: "x" }).success, false);
  assert.equal(createProductRequestSchema.safeParse({ ...request, variants: [] }).success, false);
  assert.equal(createProductRequestSchema.safeParse({ ...request, photoIds: undefined }).success, false);
  assert.equal(createProductRequestSchema.safeParse({ ...request, photoIds: [id(40), id(41)] }).success, true);
  assert.equal(createProductRequestSchema.safeParse({ ...request, options: [{ ...request.options[0], extra: 1 }] }).success, false);
});

test("save requests are strict", () => {
  const save = { structureVersion: 2, name: "Polo", description: null, options: [], variants: [], newVariants: [], deletedVariantIds: [] };
  assert.ok(saveProductRequestSchema.safeParse(save).success);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, structureVersion: -1 }).success, false);
  assert.deepEqual(saveProductRequestSchema.parse({ ...save, photoIds: [] }).photoIds, []);
  assert.equal(saveProductRequestSchema.parse(save).photoIds, undefined);
});

test("list items report active variants and a nullable minimum price", () => {
  const item = { id: id(1), name: "Polo", hidden: false, variantCount: 2, activeVariantCount: 0, minSalePrice: null, hasDifferentPrices: false, totalStock: 0 };
  assert.ok(productListResponseSchema.safeParse({ items: [item], page: 1, pageSize: 20, total: 1 }).success);
});

test("limits, text normalization and typed codes", () => {
  assert.deepEqual(productOptionLimits, { options: 3, valuesPerOption: 30, variants: 100, nameLength: 30 });
  assert.equal(normalizeOptionText("  M "), "m");
  assert.ok(productApiErrorCodeSchema.safeParse("PRODUCT_CHANGED").success);
  assert.equal(productApiErrorCodeSchema.safeParse("NOPE").success, false);
  assert.ok(productIssueReasonSchema.safeParse("ID_CONFLICT").success);
  for (const reason of ["TOO_MANY_PHOTOS", "DUPLICATE_PHOTO", "PHOTO_NOT_FOUND"]) assert.ok(productIssueReasonSchema.safeParse(reason).success, reason);
  assert.deepEqual(productPhotoLimits, { maxPhotos: 12 });
  assert.equal(productIssueReasonSchema.safeParse("INVALID_ATTRIBUTES").success, false);
  for (const code of ["PRODUCT_CHANGED", "ID_CONFLICT", "DUPLICATE_COMBINATION", "VARIANT_HAS_ORDERS", "VARIANT_HAS_STOCK", "LAST_VARIANT", "PRODUCT_WITHOUT_OPTIONS"])
    assert.ok(apiErrorCodeSchema.safeParse(code).success, code);
});

test("the save response is the product detail plus whether the catalog was emptied", () => {
  assert.equal(saveProductResponseSchema.safeParse({ ...detail(), catalogEmptied: true }).data?.catalogEmptied, true);
  assert.equal(saveProductResponseSchema.safeParse(detail()).success, false);
  const mismatched = detail();
  mismatched.product.variants[0].salePrice = { amount: 10, currency: "USD" };
  assert.equal(saveProductResponseSchema.safeParse({ ...mismatched, catalogEmptied: false }).success, false);
});

test("saving may omit hidden and creating requires it", () => {
  const save = { structureVersion: 1, name: "Polo", description: null, options: [], variants: [], newVariants: [], deletedVariantIds: [] };
  assert.equal(saveProductRequestSchema.safeParse(save).success, true);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, hidden: true }).success, true);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, hidden: "yes" }).success, false);
  const create = { id: "11111111-1111-4111-8111-111111111111", name: "Polo", description: null, photoIds: [], currency: "PEN", options: [], variants: [{ values: [], sku: null, salePrice: 1, purchasePrice: null, initialStock: 0 }] };
  assert.equal(createProductRequestSchema.safeParse(create).success, false);
  assert.equal(createProductRequestSchema.safeParse({ ...create, hidden: false }).success, true);
});

const tier = (minQuantity, unitPrice) => ({ minQuantity, unitPrice });
const variantRequest = { id: id(20), sku: null, salePrice: 10, purchasePrice: null };

test("product detail schema requires the volume prices of every variant and accepts a sorted list in the product currency", () => {
  const body = detail();
  body.product.variants[0].volumePrices = [tier(10, money), tier(50, { amount: 6, currency: "PEN" })].map(({ minQuantity }, index) => ({ minQuantity, unitPrice: { amount: [8, 6][index], currency: "PEN" } }));
  assert.ok(productDetailResponseSchema.safeParse(body).success);
  delete body.product.variants[1].volumePrices;
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
});

test("product detail schema rejects tiers in another currency, repeated minimums and unsorted minimums", () => {
  const priced = (minimums, currency = "PEN") => {
    const body = detail();
    body.product.variants[0].volumePrices = minimums.map((minQuantity) => ({ minQuantity, unitPrice: { amount: 5, currency } }));
    return body;
  };
  assert.ok(productDetailResponseSchema.safeParse(priced([10, 50])).success);
  assert.equal(productDetailResponseSchema.safeParse(priced([10], "USD")).success, false);
  assert.equal(productDetailResponseSchema.safeParse(priced([10, 10])).success, false);
  assert.equal(productDetailResponseSchema.safeParse(priced([50, 10])).success, false);
});

test("create, save and variant update requests take optional volume prices and reject unknown tier fields", () => {
  const create = { id: id(1), name: "Polo", description: null, photoIds: [], hidden: false, currency: "PEN", options: [],
    variants: [{ values: [], sku: null, salePrice: 10, purchasePrice: null, initialStock: 1 }] };
  assert.ok(createProductRequestSchema.safeParse(create).success);
  assert.ok(createProductRequestSchema.safeParse({ ...create, variants: [{ ...create.variants[0], volumePrices: [tier(10, 8)] }] }).success);
  assert.equal(createProductRequestSchema.safeParse({ ...create, variants: [{ ...create.variants[0], volumePrices: [{ minQuantity: 10, unitPrice: 8, extra: 1 }] }] }).success, false);
  const save = { structureVersion: 1, name: "Polo", description: null, options: [], variants: [variantRequest], newVariants: [], deletedVariantIds: [] };
  assert.ok(saveProductRequestSchema.safeParse(save).success);
  assert.deepEqual(saveProductRequestSchema.parse({ ...save, variants: [{ ...variantRequest, volumePrices: [] }] }).variants[0].volumePrices, []);
  assert.ok(saveProductRequestSchema.safeParse({ ...save, newVariants: [{ values: [], sku: null, salePrice: 10, purchasePrice: null, initialStock: 0, volumePrices: [tier(10, 8)] }] }).success);
  assert.ok(updateVariantRequestSchema.safeParse({ volumePrices: [tier(10, 8)] }).success);
  assert.equal("volumePrices" in updateVariantRequestSchema.parse({ salePrice: 9 }), false);
  assert.equal(updateVariantRequestSchema.safeParse({ volumePrices: [{ minQuantity: "10", unitPrice: 8 }] }).success, false);
});

test("the issue reasons include every tier reason and the issue carries the tier index and the conflicting tier", () => {
  for (const reason of ["INVALID_MIN_QUANTITY", "DUPLICATE_MIN_QUANTITY", "NOT_BELOW_SALE_PRICE", "NOT_DECREASING", "TOO_MANY_VOLUME_PRICES", "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", "REQUIRED", "INVALID_PRICE", "INVALID_PRECISION"])
    assert.ok(productIssueReasonSchema.safeParse(reason).success, reason);
  const tierIssue = productApiIssueSchema.parse({ scope: "variant", variantId: id(20), field: "volumePrices", tierIndex: 1, reason: "NOT_DECREASING" });
  assert.equal(tierIssue.tierIndex, 1);
  const conflict = productApiIssueSchema.parse({ scope: "variant", variantId: id(20), field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minQuantity: 10, minimum: 8 });
  assert.deepEqual([conflict.minQuantity, conflict.minimum, conflict.tierIndex], [10, 8, undefined]);
  assert.equal(productApiIssueSchema.safeParse({ field: "volumePrices", reason: "X", tierIndex: -1 }).success, false);
});

test("category entries are optional on create and save, an id or a name and never both", () => {
  const save = { structureVersion: 2, name: "Polo", description: null, options: [], variants: [], newVariants: [], deletedVariantIds: [] };
  // A body from an installed mobile build never sends categories.
  assert.equal(saveProductRequestSchema.parse(save).categories, undefined);
  assert.deepEqual(saveProductRequestSchema.parse({ ...save, categories: [{ id: id(50) }, { name: "Polos" }] }).categories, [{ id: id(50) }, { name: "Polos" }]);
  assert.deepEqual(saveProductRequestSchema.parse({ ...save, categories: [] }).categories, []);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, categories: [{ id: id(50), name: "Polos" }] }).success, false);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, categories: [{ id: "not-a-uuid" }] }).success, false);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, categories: [{}] }).success, false);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, categories: [{ name: "x".repeat(201) }] }).success, false);
  assert.equal(saveProductRequestSchema.safeParse({ ...save, categories: Array.from({ length: 51 }, () => ({ name: "a" })) }).success, false);
  const create = {
    id: id(1), name: "Polo", description: null, photoIds: [], hidden: false, currency: "PEN", options: [],
    variants: [{ values: [], sku: null, salePrice: 10, purchasePrice: null, initialStock: 0 }],
  };
  assert.equal(createProductRequestSchema.parse(create).categories, undefined);
  assert.ok(createProductRequestSchema.safeParse({ ...create, categories: [{ name: "Polos" }] }).success);
  assert.equal(createProductRequestSchema.safeParse({ ...create, categories: [{ id: id(50), extra: 1 }] }).success, false);
  assert.ok(productIssueReasonSchema.safeParse("TOO_MANY_CATEGORIES").success);
  assert.ok(productIssueReasonSchema.safeParse("CATEGORY_LIMIT_REACHED").success);
});

test("a detail response with categories parses and keeps them in order", () => {
  const body = detail();
  body.product.categories = [{ id: id(60), name: "Polos" }, { id: id(61), name: "Liquidación" }];
  const parsed = productDetailResponseSchema.safeParse(body);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
  assert.deepEqual(parsed.data.product.categories.map((category) => category.name), ["Polos", "Liquidación"]);
  assert.ok(saveProductResponseSchema.safeParse({ ...body, catalogEmptied: false }).success);
  body.product.categories = Array.from({ length: 11 }, (_, n) => ({ id: id(70 + n), name: `C${n}` }));
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
  delete body.product.categories;
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
});

test("the product detail object stays non-strict, so a schema without categories ignores the field", () => {
  const body = detail();
  body.product.categories = [{ id: id(60), name: "Polos" }];
  const withoutCategories = productDetailResponseSchema.shape.product.omit({ categories: true });
  const parsed = withoutCategories.safeParse(body.product);
  assert.ok(parsed.success, JSON.stringify(parsed.error?.issues));
  assert.equal("categories" in parsed.data, false);
});

test("the category list response keeps id and name and caps at the company limit", () => {
  assert.deepEqual(productCategoryListResponseSchema.parse({ categories: [{ id: id(60), name: "Casacas" }] }).categories, [{ id: id(60), name: "Casacas" }]);
  assert.equal(productCategoryListResponseSchema.safeParse({ categories: Array.from({ length: 101 }, (_, n) => ({ id: id(100 + n), name: `C${n}` })) }).success, false);
  assert.equal(productCategoryListResponseSchema.safeParse({ categories: [{ id: "x", name: "Casacas" }] }).success, false);
});

test("a category name is counted in code points: 40 emojis parse and 41 or an empty name do not", () => {
  const withName = (name) => { const body = detail(); body.product.categories = [{ id: id(60), name }]; return body; };
  assert.ok(productDetailResponseSchema.safeParse(withName("🔥".repeat(40))).success);
  assert.ok(saveProductResponseSchema.safeParse({ ...withName("🔥".repeat(40)), catalogEmptied: false }).success);
  assert.ok(productCategoryListResponseSchema.safeParse({ categories: [{ id: id(60), name: "🔥".repeat(40) }] }).success);
  assert.equal(productDetailResponseSchema.safeParse(withName("🔥".repeat(41))).success, false);
  assert.equal(productCategoryListResponseSchema.safeParse({ categories: [{ id: id(60), name: "🔥".repeat(41) }] }).success, false);
  assert.equal(productDetailResponseSchema.safeParse(withName("")).success, false);
});

test("accepts a save variant with photoId null to clear its chosen photo", () => {
  const save = (variant) => ({ structureVersion: 2, name: "Polo", description: null, options: [], variants: [variant], newVariants: [], deletedVariantIds: [] });
  const variant = { id: id(20), sku: null, salePrice: 10, purchasePrice: null };
  assert.equal(saveProductRequestSchema.parse(save(variant)).variants[0].photoId, undefined);
  assert.equal(saveProductRequestSchema.parse(save({ ...variant, photoId: null })).variants[0].photoId, null);
  assert.equal(saveProductRequestSchema.parse(save({ ...variant, photoId: id(30) })).variants[0].photoId, id(30));
  assert.equal(saveProductRequestSchema.safeParse(save({ ...variant, photoId: "x" })).success, false);
  const added = { values: [], sku: null, salePrice: 10, purchasePrice: null, initialStock: 0 };
  const withNew = (newVariant) => ({ ...save(variant), newVariants: [newVariant] });
  assert.equal(saveProductRequestSchema.parse(withNew({ ...added, photoId: id(30) })).newVariants[0].photoId, id(30));
  assert.equal(saveProductRequestSchema.safeParse(withNew({ ...added, photoId: null })).success, false);
});

test("rejects a value with photoIds as an unknown field", () => {
  const option = (values) => ({ id: id(10), name: "Talla", values });
  const save = (values) => ({ structureVersion: 2, name: "Polo", description: null, options: [option(values)], variants: [], newVariants: [], deletedVariantIds: [] });
  assert.ok(saveProductRequestSchema.safeParse(save([{ id: id(11), name: "S" }])).success);
  assert.equal(saveProductRequestSchema.safeParse(save([{ id: id(11), name: "S", photoIds: [id(30)] }])).success, false);
  const create = { id: id(1), name: "Polo", description: null, photoIds: [], hidden: false, currency: "PEN",
    options: [option([{ id: id(11), name: "S", photoIds: [] }])], variants: [{ values: [id(11)], sku: null, salePrice: 10, purchasePrice: null, initialStock: 0 }] };
  assert.equal(createProductRequestSchema.safeParse(create).success, false);
});

test("rejects a detail whose variant photoId is not one of the product photos", () => {
  const photo = (n) => ({ id: id(n), url: `https://img.test/${n}.jpg` });
  const body = detail();
  body.product.photos = [photo(30), photo(31)];
  body.product.variants[0].photoId = id(31);
  assert.ok(productDetailResponseSchema.safeParse(body).success);
  body.product.variants[0].photoId = id(32);
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
  delete body.product.variants[0].photoId;
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
});

test("accepts a detail with twelve photos and rejects one with thirteen", () => {
  const photos = (count) => Array.from({ length: count }, (_, index) => ({ id: id(40 + index), url: `https://img.test/${index}.jpg` }));
  const body = detail();
  body.product.photos = photos(12);
  assert.ok(productDetailResponseSchema.safeParse(body).success);
  body.product.photos = photos(13);
  assert.equal(productDetailResponseSchema.safeParse(body).success, false);
});
