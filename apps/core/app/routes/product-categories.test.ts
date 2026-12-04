import { afterEach, expect, test, vi } from "vitest";
import type { ActionFunctionArgs } from "react-router";
import { action } from "@core/app/routes/product-categories";
import { productCategories } from "@core/src/features/products/product-categories";

afterEach(() => vi.restoreAllMocks());

const id = "00000000-0000-4000-8000-000000000001";
const send = (body: unknown) => action({ request: new Request("http://localhost/es-PE/products/categories", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } }) } as ActionFunctionArgs);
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
