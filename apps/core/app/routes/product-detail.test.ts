import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { log } from "@core/src/shared/infrastructure/logger";
import { afterEach, expect, test, vi } from "vitest";
import type { ActionFunctionArgs, ClientActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { action, clientAction, loader, shouldRevalidate } from "@core/app/routes/product-detail";
import { catalogStorefront } from "@core/src/features/catalog";
import * as presenter from "@core/src/features/products/presentation/product-presenter";
import { productEditing } from "@core/src/features/products/product-editing";
import type { SavedProduct } from "@core/src/features/products/application/save-product";
// The feature is off, so stock is the main warehouse's, unless a test gives the person their warehouses.
const given = vi.hoisted((): { warehouses: { id: string; name: string }[] | null } => ({ warehouses: null }));
vi.mock("@core/src/features/branches/composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/features/branches/composition")>();
  const main = { id: "b", warehouse: { id: "w", name: "Principal" } };
  const off = { enabled: false, everyBranch: true, main, branches: [main], sellsIn: [main], warehouses: [main.warehouse] };
  const loadWorkplaces = async () => ({ success: true, data: given.warehouses ? { ...off, enabled: true, warehouses: given.warehouses } : off });
  return { ...actual, branches: { ...actual.branches, loadWorkplaces } };
});

const id = "00000000-0000-4000-8000-000000000099";
const context = { get: () => ({ company: { id: "00000000-0000-4000-8000-000000000001", country: "PE" }, user: { id: "user-1" }, permissions: permissionsOf("admin") }) } as unknown as ActionFunctionArgs["context"];
const valid = { structureVersion: 3, name: "Nuevo", description: null, options: [], variants: [], newVariants: [], deletedVariantIds: [] };
const put = (body: unknown, path = "/es-PE/products/1") => new Request(`http://localhost${path}`, { method: "PUT", body: JSON.stringify(body) });
const run = (request: Request) => action({ request, context, params: { productId: id } } as unknown as ActionFunctionArgs);

afterEach(() => { given.warehouses = null; vi.restoreAllMocks(); });

test("rejects manipulated non-editable fields before invoking the save", async () => {
  const save = vi.spyOn(productEditing, "save");
  expect(await run(put({ ...valid, currency: "PEN" }))).toMatchObject({ errors: { form: "La solicitud contiene campos no permitidos." } });
  expect(save).not.toHaveBeenCalled();
});

test("surfaces expected save failures on the form and reports an uncertain result with the reload notice", async () => {
  vi.spyOn(productEditing, "save").mockResolvedValue({ success: false, error: { code: "PRODUCT_NOT_FOUND", message: "Missing" } });
  expect(await run(put(valid))).toEqual({ errors: { form: "El producto ya no está disponible." }, issues: [] });
  vi.spyOn(productEditing, "save").mockRejectedValue(new Error("secret database detail"));
  vi.spyOn(log, "error").mockImplementation(() => {});
  expect(await run(put(valid))).toEqual({ errors: { inDoubt: "Puede que se hayan guardado los cambios. Recarga el producto para revisarlos." }, issues: [] });
});

test("answers a stale structure version with the reload notice and keeps the rejection per row", async () => {
  vi.spyOn(productEditing, "save").mockResolvedValue({ success: false, error: { code: "PRODUCT_CHANGED", message: "Changed" } });
  expect(await run(put(valid))).toEqual({ errors: { changed: "Este producto cambió desde que lo abriste. Recarga el producto para ver los cambios." }, issues: [] });
  vi.spyOn(productEditing, "save").mockResolvedValue({ success: false, error: { code: "VALIDATION_ERROR", message: "Invalid", issues: [
    { scope: "newVariant", index: 0, field: "sku", reason: "DUPLICATE_SKU", message: "dup" },
  ] } });
  expect(await run(put(valid))).toMatchObject({ errors: { sku: "Este SKU ya está en uso." }, issues: [{ scope: "newVariant", index: 0, message: "SKU en uso por otra variante" }] });
});

/** Which warehouses the page asks the product with, and which one it opens on; `warehouse` is the one named in the address. */
async function opensWith(warehouses: { id: string; name: string }[], warehouse?: string, role: "admin" | "seller" = "admin") {
  given.warehouses = warehouses;
  const get = vi.spyOn(productEditing, "get").mockResolvedValue({ success: true, data: { categories: [] } } as never);
  vi.spyOn(presenter, "toProductDetailResponse").mockReturnValue({ product: {} } as never);
  const personContext = { get: () => ({ ...(context.get as unknown as () => object)(), permissions: permissionsOf(role) }) };
  const page = await loader({ context: personContext, params: { productId: id }, request: new Request(`http://localhost/es-PE/products/${id}${warehouse ? `?warehouseId=${warehouse}` : ""}`) } as unknown as LoaderFunctionArgs);
  return { scope: get.mock.calls[0]![1], selected: page.selected };
}
const surco = { id: "s", name: "Surco" };
const miraflores = { id: "m", name: "Miraflores" };

test("a person with several warehouses opens the product on the sum of theirs, not on the main one", async () => {
  expect(await opensWith([surco, miraflores])).toEqual({ scope: ["s", "m"], selected: null });
});

test("a warehouse named in the address opens the product on its units", async () => {
  expect(await opensWith([surco, miraflores], "m")).toEqual({ scope: ["m"], selected: "m" });
  expect(await opensWith([surco, miraflores], "m", "seller")).toEqual({ scope: ["m"], selected: "m" });
});

test("a person with one of several warehouses opens the product on it", async () => {
  expect(await opensWith([surco])).toEqual({ scope: ["s"], selected: "s" });
});

test("maps absence and technical failures while loading the edit form", async () => {
  vi.spyOn(productEditing, "get").mockResolvedValue({ success: true, data: null });
  await expect(loader({ context, params: { productId: id }, request: new Request(`http://localhost/es-PE/products/${id}`) } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
  vi.spyOn(productEditing, "get").mockRejectedValue(new Error("secret storage detail"));
  vi.spyOn(log, "error").mockImplementation(() => {});
  await expect(loader({ context, params: { productId: id }, request: new Request(`http://localhost/es-PE/products/${id}`) } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 503 });
});

// A 5xx status keeps React Router from revalidating the loaders, which also fail offline and would replace the form with the load error.
const clientRun = (serverAction: () => Promise<unknown>) => clientAction({ request: put(valid, `/es-PE/products/${id}`), serverAction } as unknown as ClientActionFunctionArgs);

test("a save that gets no response keeps the form with the connection notice and a status that skips revalidation", async () => {
  expect(await clientRun(async () => { throw new TypeError("Failed to fetch"); })).toMatchObject({
    data: { errors: { form: "No se pudo guardar. Revisa tu conexión e inténtalo otra vez." }, issues: [] }, init: { status: 503 },
  });
});

test("a gateway failure on the save keeps the form with the uncertain-result notice", async () => {
  const inDoubt = { data: { errors: { inDoubt: "Puede que se hayan guardado los cambios. Recarga el producto para revisarlos." }, issues: [] }, init: { status: 503 } };
  expect(await clientRun(async () => { throw new Response("Bad gateway", { status: 504 }); })).toMatchObject(inDoubt);
  expect(await clientRun(async () => { throw { status: 502, statusText: "Bad Gateway", data: "html", internal: true }; })).toMatchObject(inDoubt);
});

test("a rejection from the server passes through and a client error still reaches the error boundary", async () => {
  const answer = { errors: { form: "x" }, issues: [] };
  expect(await clientRun(async () => answer)).toBe(answer);
  const refused = new Response("nope", { status: 403 });
  await expect(clientRun(async () => { throw refused; })).rejects.toBe(refused);
});

const savedProduct = (hidLastOffered: boolean) => ({ hidLastOffered, detail: { product: { id, currency: "PEN" } } }) as unknown as SavedProduct;
const location = (response: unknown) => (response as Response).headers.get("Location");

test("a save that hid the last offered product of a published catalog redirects with the last-visible flag", async () => {
  vi.spyOn(productEditing, "save").mockResolvedValue({ success: true, data: savedProduct(true) });
  vi.spyOn(catalogStorefront, "describe").mockResolvedValue({ success: true, data: { currency: "PEN", catalog: { kind: "published" } } } as never);
  expect(location(await run(put(valid)))).toBe(`/es-PE/products/${id}?saved=1&catalogEmptied=1`);
});

test("a save that left the catalog as it was redirects without the last-visible flag and reads no storefront", async () => {
  vi.spyOn(productEditing, "save").mockResolvedValue({ success: true, data: savedProduct(false) });
  const describe = vi.spyOn(catalogStorefront, "describe");
  expect(location(await run(put(valid)))).toBe(`/es-PE/products/${id}?saved=1`);
  expect(describe).not.toHaveBeenCalled();
});

test("the loader exposes the saved and last-visible flags from the query", async () => {
  vi.spyOn(productEditing, "get").mockResolvedValue({ success: true, data: { categories: [] } } as never);
  vi.spyOn(presenter, "toProductDetailResponse").mockReturnValue({ product: { id, name: "Casaca", hidden: true } } as never);
  const load = (query: string) => loader({ context, params: { productId: id }, request: new Request(`http://localhost/es-PE/products/${id}${query}`) } as unknown as LoaderFunctionArgs);
  expect(await load("?saved=1&catalogEmptied=1")).toMatchObject({ saved: true, catalogEmptied: true });
  expect(await load("?saved=1")).toMatchObject({ saved: true, catalogEmptied: false });
});

const variantPath = "/es-PE/products/1/variants/2";

test("the product page does not revalidate after a variant update from the modal", () => {
  const modal = (intent: string, actionResult: unknown) => shouldRevalidate({ formAction: variantPath, json: { intent }, actionResult, defaultShouldRevalidate: true });
  expect(modal("update", { intent: "update", saved: "Variante guardada." })).toBe(false);
  expect(modal("status", { intent: "status", saved: "Variante desactivada." })).toBe(false);
  expect(modal("delete", { intent: "delete", failed: true, errors: {} })).toBe(false);
});

test("the product page reloads once after a variant delete from the modal", () => {
  expect(shouldRevalidate({ formAction: variantPath, json: { intent: "delete" }, actionResult: { intent: "delete", deleted: true }, defaultShouldRevalidate: true })).toBe(true);
  expect(shouldRevalidate({ formAction: "/es-PE/products/1", actionResult: { errors: {}, issues: [] }, defaultShouldRevalidate: true })).toBe(false);
  expect(shouldRevalidate({ formAction: "/es-PE/products/1", actionResult: undefined, defaultShouldRevalidate: true })).toBe(true);
});
