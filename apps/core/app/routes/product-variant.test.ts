import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { log } from "@core/src/shared/infrastructure/logger";
import { afterEach, expect, test, vi } from "vitest";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { action, clientAction, loader } from "@core/app/routes/product-variant";
import { productEditing } from "@core/src/features/products/product-editing";
import { productVariantActions } from "@core/src/features/products/product-variant-actions";
import type { Detail } from "@core/src/features/products/application/get";
// The person's places are not what these tests are about: the feature is off, so stock is the main warehouse's.
vi.mock("@core/src/features/branches/composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/features/branches/composition")>();
  const main = { id: "b", warehouse: { id: "w", name: "Principal" } };
  const loadWorkplaces = async () => ({ success: true, data: { enabled: false, everyBranch: true, main, branches: [main], sellsIn: [main], warehouses: [main.warehouse] } });
  return { ...actual, branches: { ...actual.branches, loadWorkplaces } };
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const productId = id(50), variantId = id(60), color = id(1), azul = id(2);
const context = { get: () => ({ company: { id: id(9), country: "PE" }, user: { id: "user-1" }, permissions: permissionsOf("admin") }) } as unknown as ActionFunctionArgs["context"];
const url = `http://localhost/es-PE/products/${productId}/variants/${variantId}`;
const loadArgs = (variant = variantId, path = url) => ({ context, params: { productId, variantId: variant }, request: new Request(path) }) as unknown as LoaderFunctionArgs;
const post = (body: unknown) => ({ context, params: { productId, variantId }, request: new Request(url, { method: "POST", body: JSON.stringify(body) }) }) as unknown as ActionFunctionArgs;

const detail = (options: readonly object[] = [{ id: color, name: "Color", values: [{ id: azul, name: "Azul" }] }], quantity = 0): Detail => ({
  product: {
    id: productId, name: "Polo", hidden: false, currency: "PEN", qrCode: id(51), createdAt: new Date(0), updatedAt: new Date(0), structureVersion: 1, options,
    variants: [{ id: variantId, combination: options.length ? { [color]: azul } : {}, salePrice: { amount: 10, currency: "PEN" }, volumePrices: [], qrCode: id(70), status: "active", stock: { quantity }, photoId: null }],
  },
  orderedVariantIds: new Set<string>(),
  categories: [],
  photos: [],
}) as unknown as Detail;

afterEach(() => vi.restoreAllMocks());

test("opening the old variant address redirects to the product page", async () => {
  const response = await loader(loadArgs()) as Response;
  expect(response.status).toBe(302);
  expect(response.headers.get("Location")).toBe(`/es-PE/products/${productId}`);
  const other = await loader(loadArgs(id(99))) as Response;
  expect(other.headers.get("Location")).toBe(`/es-PE/products/${productId}`);
});

test("the old variant address of an id that is not a product answers not found", () => {
  expect(() => loader({ ...loadArgs(), params: { productId: "x", variantId } } as unknown as LoaderFunctionArgs)).toThrow();
});

test("variant detail action runs the requested use case and answers the rejection next to its field", async () => {
  const update = vi.spyOn(productVariantActions, "update").mockResolvedValue({ success: false, error: { code: "DUPLICATE_SKU", message: "dup" } });
  expect(await action(post({ intent: "update", sku: "A-1" }))).toEqual({ intent: "update", failed: true, errors: { sku: "Este SKU ya lo usa otra variante." } });
  expect(update).toHaveBeenCalledWith({ warehouseId: null, productId, variantId, sku: "A-1" }, "user-1", ["w"]);
  const status = vi.spyOn(productVariantActions, "changeStatus").mockResolvedValue({ success: true, data: detail() });
  expect(await action(post({ intent: "status", status: "inactive" }))).toMatchObject({ intent: "status", saved: "Variante desactivada.", product: { id: productId } });
  expect(status).toHaveBeenCalledWith({ productId, variantId, status: "inactive" }, "user-1", ["w"]);
});

test("variant detail action rejects unknown fields and reports an uncertain result as in doubt", async () => {
  const update = vi.spyOn(productVariantActions, "update");
  expect(await action(post({ intent: "update", sku: "A", companyId: "forged" }))).toMatchObject({ failed: true, errors: { form: "La solicitud contiene campos no permitidos." } });
  expect(update).not.toHaveBeenCalled();
  update.mockRejectedValue(new Error("secret"));
  vi.spyOn(log, "error").mockImplementation(() => {});
  expect(await action(post({ intent: "update", sku: "A" }))).toEqual({ intent: "update", failed: true, errors: { inDoubt: "No se pudo confirmar si se guardó la variante. Inténtalo otra vez." } });
});

test("variant detail action explains why a variant cannot be deleted and answers only that it was deleted", async () => {
  const remove = vi.spyOn(productVariantActions, "delete").mockResolvedValue({ success: false, error: { code: "VARIANT_HAS_STOCK", message: "stock" } });
  vi.spyOn(productEditing, "get").mockResolvedValue({ success: true, data: detail(undefined, 6) });
  expect(await action(post({ intent: "delete" }))).toEqual({ intent: "delete", failed: true, errors: { form: "Tiene 6 unidades en stock, por eso no se puede eliminar. Puedes desactivarla." } });
  remove.mockResolvedValue({ success: true, data: detail() });
  const get = vi.spyOn(productEditing, "get");
  expect(await action(post({ intent: "delete" }))).toEqual({ intent: "delete", deleted: true });
  expect(get).toHaveBeenCalledTimes(1);
});

test("variant detail action reports a malformed body under the intent it names", async () => {
  expect(await action(post({ intent: "combination", values: "x" }))).toMatchObject({ intent: "update", failed: true });
  expect(await action(post({ intent: "status", status: "paused" }))).toMatchObject({ intent: "status", failed: true });
  expect(await action(post({ intent: "nope" }))).toMatchObject({ intent: "update", failed: true });
});

const clientRun = (body: unknown, serverAction: () => Promise<unknown>) => clientAction({
  request: new Request(url, { method: "POST", body: JSON.stringify(body) }), serverAction,
} as unknown as ClientActionFunctionArgs);

test("a variant action that gets no response keeps the form with the connection notice of that action and a status that skips revalidation", async () => {
  const lost = async () => { throw new TypeError("Failed to fetch"); };
  expect(await clientRun({ intent: "status", status: "inactive" }, lost)).toMatchObject({
    data: { intent: "status", failed: true, errors: { form: "No se pudo desactivar la variante. Revisa tu conexión e inténtalo otra vez." } }, init: { status: 503 },
  });
  expect(await clientRun({ intent: "update", sku: "A" }, lost)).toMatchObject({ data: { intent: "update", failed: true }, init: { status: 503 } });
});

test("a gateway failure on a variant action keeps the form with the uncertain-result notice", async () => {
  expect(await clientRun({ intent: "update", sku: "A" }, async () => { throw new Response("Gateway timeout", { status: 504 }); })).toMatchObject({
    data: { intent: "update", failed: true, errors: { inDoubt: "No se pudo confirmar si se guardó la variante. Inténtalo otra vez." } }, init: { status: 503 },
  });
});

test("a client error from the server still reaches the error boundary", async () => {
  const refused = new Response("nope", { status: 403 });
  await expect(clientRun({ intent: "update", sku: "A" }, async () => { throw refused; })).rejects.toBe(refused);
});
