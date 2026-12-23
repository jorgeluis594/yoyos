import { afterEach, expect, test, vi } from "vitest";
import type { ActionFunctionArgs } from "react-router";
import { action, clientAction, clientLoader, shouldRevalidate } from "@core/app/routes/product-categories";
import { productCategories } from "@core/src/features/products/product-categories";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

afterEach(() => vi.restoreAllMocks());

const id = "00000000-0000-4000-8000-000000000001";
const send = (body: unknown) => action({ request: new Request("http://localhost/es-PE/products/categories", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }), context: { get: () => ({ user: { id: "user-1" }, permissions: permissionsOf("admin") }) } } as unknown as ActionFunctionArgs);
const bodyOf = (result: unknown) => (result as { data: unknown; init: { status: number } });

test("the categories route rejects an unknown intent and a body with extra fields before touching categories", async () => {
  const create = vi.spyOn(productCategories, "create");
  const remove = vi.spyOn(productCategories, "delete");
  for (const body of [{ intent: "merge" }, { intent: "create", name: "Polos", companyId: id }, { intent: "delete", categoryId: id, extra: 1 }, "not json", { name: "Polos" }]) {
    const result = bodyOf(await send(body));
    expect(result.data).toEqual({ ok: false, code: "INVALID_INPUT" });
    expect(result.init.status).toBe(400);
  }
  expect(create).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

test("maps the use case answers to stable codes and statuses", async () => {
  vi.spyOn(productCategories, "create").mockResolvedValueOnce({ success: false, error: { code: "CATEGORY_LIMIT_REACHED", message: "x", maximum: 100 } });
  expect(bodyOf(await send({ intent: "create", name: "Polos" }))).toMatchObject({ data: { ok: false, code: "CATEGORY_LIMIT_REACHED", maximum: 100 }, init: { status: 409 } });
  vi.spyOn(productCategories, "rename").mockResolvedValueOnce({ success: false, error: { code: "CATEGORY_NAME_TAKEN", message: "x", name: "Polos" as never } });
  expect(bodyOf(await send({ intent: "rename", categoryId: id, name: "polos" }))).toMatchObject({ data: { ok: false, code: "CATEGORY_NAME_TAKEN", name: "Polos" }, init: { status: 409 } });
  vi.spyOn(productCategories, "delete").mockResolvedValueOnce({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "x" } });
  expect(bodyOf(await send({ intent: "delete", categoryId: id }))).toMatchObject({ data: { ok: false, code: "PERSISTENCE_UNAVAILABLE" }, init: { status: 503 } });
});

const serverAction = (outcome: () => unknown) => ({ serverAction: async () => outcome() }) as unknown as Parameters<typeof clientAction>[0];

test("a request that never left is NOT_SENT and a gateway failure is IN_DOUBT, both with the status that keeps the loader from reloading", async () => {
  const offline = await clientAction(serverAction(() => { throw new TypeError("Failed to fetch"); }));
  expect(offline).toMatchObject({ data: { ok: false, code: "NOT_SENT" }, init: { status: 503 } });
  const gateway = await clientAction(serverAction(() => { throw new Response("bad gateway", { status: 502 }); }));
  expect(gateway).toMatchObject({ data: { ok: false, code: "IN_DOUBT" }, init: { status: 503 } });
});

test("a client error answer is rethrown", async () => {
  const notFound = new Response("nope", { status: 404 });
  await expect(clientAction(serverAction(() => { throw notFound; }))).rejects.toBe(notFound);
});

test("the list reloads after a missing category and an answer in doubt, not after an unsent request, and follows the default otherwise", () => {
  const result = (code: string, defaultShouldRevalidate: boolean) => shouldRevalidate({ actionResult: { ok: false, code }, defaultShouldRevalidate });
  for (const code of ["CATEGORY_NOT_FOUND", "PERSISTENCE_UNAVAILABLE", "IN_DOUBT"]) expect(result(code, false)).toBe(true);
  expect(result("NOT_SENT", true)).toBe(false);
  expect(result("CATEGORY_NAME_TAKEN", false)).toBe(false);
  expect(shouldRevalidate({ actionResult: { ok: true, intent: "delete" }, defaultShouldRevalidate: true })).toBe(true);
});

test("the form's category search gets a failed flag instead of an error, and the screen still gets the error", async () => {
  vi.spyOn(productCategories, "list").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "x" } });
  const { loader } = await import("@core/app/routes/product-categories");
  const call = (url: string) => loader({ request: new Request(url), context: { get: () => ({ permissions: permissionsOf("admin") }) } } as never);
  expect(await call("http://localhost/es-PE/products/categories?form=1")).toEqual({ categories: [], failed: true });
  await expect(call("http://localhost/es-PE/products/categories")).rejects.toMatchObject({ status: 503 });
});

const formRequest = (search: string) => new Request(`http://localhost/es-PE/products/categories${search}`);
const loadClient = (search: string, serverLoader: () => Promise<unknown>) => clientLoader({ request: formRequest(search), serverLoader } as never);

test("the form's category load that never reaches the server or gets a gateway error answers failed instead of an error", async () => {
  const failed = { categories: [], failed: true };
  expect(await loadClient("?form=1", () => Promise.reject(new TypeError("Failed to fetch")))).toEqual(failed);
  expect(await loadClient("?form=1", () => Promise.reject(new Response("bad gateway", { status: 502 })))).toEqual(failed);
});

test("the form's category load still rethrows a redirect and a client error, and a call without form=1 rethrows everything", async () => {
  const redirect = new Response(null, { status: 302, headers: { location: "/login" } });
  await expect(loadClient("?form=1", () => Promise.reject(redirect))).rejects.toBe(redirect);
  const missing = new Response("nope", { status: 404 });
  await expect(loadClient("?form=1", () => Promise.reject(missing))).rejects.toBe(missing);
  const offline = new TypeError("Failed to fetch");
  await expect(loadClient("", () => Promise.reject(offline))).rejects.toBe(offline);
});

test("a successful category load passes through unchanged", async () => {
  const answer = { categories: [{ id: "c1", name: "Polos", productCount: 2 }], failed: false };
  expect(await loadClient("?form=1", () => Promise.resolve(answer))).toBe(answer);
});
