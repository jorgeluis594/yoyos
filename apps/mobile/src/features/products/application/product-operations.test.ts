import { ok } from "@shared/functional";
import { addOption, createDraft } from "@shared/product-variants";
import { createProductApi } from "@mobile/features/products/infrastructure/product-api";
import { createProductOperations } from "@mobile/features/products/application/product-operations";
import { editorDraftOf } from "@mobile/features/products/domain/product-editor";
import type { Product, ProductId } from "@mobile/features/products/domain/product";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const productId = id(900) as ProductId;
const base = { sku: "BASE-1", salePrice: 39.9, purchasePrice: 20, stock: 4, volumePrices: [] };
const must = <T,>(edit: { success: true; data: T } | { success: false; error: { code: string } }) => { if (!edit.success) throw new Error(edit.error.code); return edit.data; };

test("creating a product without options sends its single variant from the base values", async () => {
  const request = jest.fn().mockResolvedValue(ok({ id: productId }));
  const operations = createProductOperations(createProductApi(request, () => 0));
  await operations.createProduct({ id: productId, country: "PE", name: "Camisa", photos: { kind: "untouched" }, hidden: false, categories: [], draft: createDraft(base) });
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    id: productId, name: "Camisa", description: null, photoIds: [], hidden: false, currency: "PEN", options: [],
    variants: [{ values: [], sku: "BASE-1", salePrice: 39.9, purchasePrice: 20, initialStock: 4 }],
  });
});

test("creating with options sends them in order with one variant per live combination", async () => {
  const request = jest.fn().mockResolvedValue(ok({ id: productId }));
  const operations = createProductOperations(createProductApi(request, () => 0));
  const draft = must(addOption(createDraft(base), { id: id(1), name: "Talla", values: [{ id: id(10), name: "S" }, { id: id(11), name: "M" }] }));
  await operations.createProduct({ id: productId, country: "PE", name: "Polo", description: "Algodón", photos: { kind: "set", photoIds: [id(77), id(78)] }, hidden: false, categories: [], draft });
  const body = JSON.parse(request.mock.calls[0][1].body);
  expect(body).toMatchObject({ description: "Algodón", photoIds: [id(77), id(78)], options: [{ id: id(1), name: "Talla", values: [{ id: id(10), name: "S" }, { id: id(11), name: "M" }] }] });
  expect(body.variants).toEqual([
    { values: [id(10)], sku: null, salePrice: 39.9, purchasePrice: 20, initialStock: 4 },
    { values: [id(11)], sku: null, salePrice: 39.9, purchasePrice: 20, initialStock: 4 },
  ]);
});

const saved: Product = {
  id: productId, name: "Camisa", currency: "PEN", structureVersion: 7, hidden: false, categories: [], photos: [{ id: id(77) as never, url: "https://cdn.example/a.jpg" }], options: [],
  variants: [{ id: id(100) as never, qrCode: id(200) as never, combination: [], salePrice: { amount: 20, currency: "PEN" }, stock: 1, status: "active", volumePrices: [], hasOrders: false }],
};

test("saving without touching photos omits photoIds", async () => {
  const request = jest.fn().mockResolvedValue(ok({ catalogEmptied: false, product: { ...saved, description: null, hidden: false, photos: [{ id: id(77), url: "https://cdn.example/a.jpg" }], qrCode: id(300), categories: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    variants: [{ id: id(100), combination: [], sku: null, salePrice: { amount: 20, currency: "PEN" }, purchasePrice: null, volumePrices: [], qrCode: id(200), status: "active", stock: 1, hasOrders: false }] },
  }));
  const operations = createProductOperations(createProductApi(request, () => 0));
  const result = await operations.saveProduct({ current: saved, name: "Camisa nueva", description: null, photos: { kind: "untouched" }, hidden: false, draft: editorDraftOf(saved), categories: [] });
  expect(request.mock.calls[0][1].method).toBe("PUT");
  expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({
    structureVersion: 7, name: "Camisa nueva", description: null, options: [], variants: [], newVariants: [], deletedVariantIds: [],
  });
  expect(result.success).toBe(true);
  await operations.saveProduct({ current: saved, name: "Camisa", description: null, photos: { kind: "set", photoIds: [id(78), id(77)] }, hidden: false, categories: [], draft: editorDraftOf(saved) });
  expect(JSON.parse(request.mock.calls[1][1].body).photoIds).toEqual([id(78), id(77)]);
});

test("the editor draft of a saved product starts without changes", () => {
  const draft = editorDraftOf(saved);
  expect(draft).toMatchObject({ saved: true, options: [], rows: [{ id: id(100), status: "active", hasOrders: false, marked: false }] });
});

const detailOf = (hidden: boolean, catalogEmptied: boolean) => ok({ catalogEmptied, product: { ...saved, description: null, hidden, photos: [], qrCode: id(300), categories: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  variants: [{ id: id(100), combination: [], sku: null, salePrice: { amount: 20, currency: "PEN" }, purchasePrice: null, volumePrices: [], qrCode: id(200), status: "active", stock: 1, hasOrders: false }] } });

test("saving a switch turned on sends hidden and omits it once toggled back", async () => {
  const request = jest.fn().mockResolvedValue(detailOf(true, true));
  const operations = createProductOperations(createProductApi(request, () => 0));
  const command = { current: saved, name: "Camisa", description: null, photos: { kind: "untouched" } as const, categories: [], draft: editorDraftOf(saved) };
  const result = await operations.saveProduct({ ...command, hidden: true });
  expect(JSON.parse(request.mock.calls[0][1].body).hidden).toBe(true);
  expect(result.success && result.data).toMatchObject({ catalogEmptied: true, product: { hidden: true } });
  await operations.saveProduct({ ...command, hidden: false });
  expect(JSON.parse(request.mock.calls[1][1].body)).not.toHaveProperty("hidden");
});

test("a hidden product shown again is saved with hidden false", async () => {
  const request = jest.fn().mockResolvedValue(detailOf(false, false));
  const operations = createProductOperations(createProductApi(request, () => 0));
  await operations.saveProduct({ current: { ...saved, hidden: true }, name: "Camisa", description: null, photos: { kind: "untouched" }, hidden: false, categories: [], draft: editorDraftOf(saved) });
  expect(JSON.parse(request.mock.calls[0][1].body).hidden).toBe(false);
});

test("creating a hidden product sends hidden true", async () => {
  const request = jest.fn().mockResolvedValue(ok({ id: productId }));
  const operations = createProductOperations(createProductApi(request, () => 0));
  await operations.createProduct({ id: productId, country: "PE", name: "Polo", photos: { kind: "untouched" }, hidden: true, categories: [], draft: createDraft(base) });
  expect(JSON.parse(request.mock.calls[0][1].body).hidden).toBe(true);
});

const chip = (name: string, existing?: number) => ({ id: existing === undefined ? null : id(existing), name });
const emptyDetail = detailOf(false, false);

test("create sends the chips as ids and names in order and omits categories when there are none", async () => {
  const request = jest.fn().mockResolvedValue(ok({ id: productId }));
  const operations = createProductOperations(createProductApi(request, () => 0));
  const command = { id: productId, country: "PE" as const, name: "Polo", photos: { kind: "untouched" } as const, hidden: false, draft: createDraft(base) };
  await operations.createProduct({ ...command, categories: [chip("Liquidación", 50), chip("polos")] });
  expect(JSON.parse(request.mock.calls[0][1].body).categories).toEqual([{ id: id(50) }, { name: "polos" }]);
  await operations.createProduct({ ...command, categories: [] });
  expect(JSON.parse(request.mock.calls[1][1].body)).not.toHaveProperty("categories");
});

const stored = { ...saved, categories: [{ id: id(50) as never, name: "Polos" }, { id: id(51) as never, name: "Liquidación" }] };
const saveCommand = { name: "Camisa", description: null, photos: { kind: "untouched" } as const, hidden: false, draft: editorDraftOf(stored) };

test("save omits categories when the chips equal the loaded ones", async () => {
  const request = jest.fn().mockResolvedValue(emptyDetail);
  const operations = createProductOperations(createProductApi(request, () => 0));
  await operations.saveProduct({ ...saveCommand, current: stored, categories: [chip("Polos", 50), chip("Liquidación", 51)] });
  expect(JSON.parse(request.mock.calls[0][1].body)).not.toHaveProperty("categories");
});

test("save sends the whole list when a chip was removed or a name added", async () => {
  const request = jest.fn().mockResolvedValue(emptyDetail);
  const operations = createProductOperations(createProductApi(request, () => 0));
  await operations.saveProduct({ ...saveCommand, current: stored, categories: [chip("Polos", 50)] });
  expect(JSON.parse(request.mock.calls[0][1].body).categories).toEqual([{ id: id(50) }]);
  await operations.saveProduct({ ...saveCommand, current: stored, categories: [chip("Polos", 50), chip("Liquidación", 51), chip("polos")] });
  expect(JSON.parse(request.mock.calls[1][1].body).categories).toEqual([{ id: id(50) }, { id: id(51) }, { name: "polos" }]);
  await operations.saveProduct({ ...saveCommand, current: stored, categories: [] });
  expect(JSON.parse(request.mock.calls[2][1].body).categories).toEqual([]);
});

test("saving sends photoIds only for the values whose list changed", async () => {
  const request = jest.fn().mockResolvedValue(ok({}));
  const operations = createProductOperations(createProductApi(request, () => 0));
  const withColors: Product = { ...saved, options: [{ id: id(1) as never, name: "Color", values: [{ id: id(10) as never, name: "Rojo", photos: [] }, { id: id(11) as never, name: "Azul", photos: [] }] }],
    variants: [{ ...saved.variants[0]!, combination: [{ optionId: id(1) as never, valueId: id(10) as never }] }, { ...saved.variants[0]!, id: id(101) as never, combination: [{ optionId: id(1) as never, valueId: id(11) as never }] }] };
  await operations.saveProduct({
    current: withColors, name: "Camisa", description: null, photos: { kind: "untouched" }, hidden: false, categories: [], draft: editorDraftOf(withColors),
    valuePhotos: { [id(10)]: { kind: "set", photoIds: [id(80), id(81)] }, [id(11)]: { kind: "untouched" } },
  });
  const sent = JSON.parse(request.mock.calls[0][1].body).options;
  expect(sent).toEqual([{ id: id(1), name: "Color", values: [{ id: id(10), name: "Rojo", photoIds: [id(80), id(81)] }, { id: id(11), name: "Azul" }] }]);
});

test("creating sends the photo ids of a new value", async () => {
  const request = jest.fn().mockResolvedValue(ok({ id: productId }));
  const operations = createProductOperations(createProductApi(request, () => 0));
  const draft = must(addOption(createDraft(base), { id: id(1), name: "Color", values: [{ id: id(10), name: "Rojo" }, { id: id(11), name: "Azul" }] }));
  await operations.createProduct({ id: productId, country: "PE", name: "Polo", photos: { kind: "untouched" }, hidden: false, categories: [], draft, valuePhotos: { [id(10)]: { kind: "set", photoIds: [id(80)] } } });
  expect(JSON.parse(request.mock.calls[0][1].body).options[0].values).toEqual([{ id: id(10), name: "Rojo", photoIds: [id(80)] }, { id: id(11), name: "Azul" }]);
});
