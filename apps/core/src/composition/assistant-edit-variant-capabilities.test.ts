import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import type { EditVariantRequest } from "@core/src/features/assistants/application/edit-variant-by-assistant";
import { display } from "@core/src/features/assistants/presentation/display";
import { createEditVariantToolDependencies, type EditVariantCapabilityPorts } from "@core/src/composition/assistant-edit-variant-capabilities";
import type { AssistantVariantEdited, EditVariantForAssistantError } from "@core/src/features/products/application/edit-variant-for-assistant";
import type { StorefrontState } from "@core/src/features/catalog";
import { mAzul, mNegro, productId, shirts } from "@core/src/features/products/application/variant-action-fixtures";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "u" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  ...auditAccessData, scopes: ["products:read", "products:write"], lastUsedAt: null,
};
const request = (changes: EditVariantRequest["changes"], combination: string | null = "M / Negro", id: string = productId): EditVariantRequest => ({ ref: { kind: "combination", productId: id, combination }, changes });

const product = shirts();
const variantOf = (id: string, quantity: number, status: "active" | "inactive" = "active") => ({ ...product.variants.find((v) => v.id === id)!, status, stock: { variantId: id, quantity } }) as never;
const edited = (stockBefore: number, stockAfter: number): AssistantVariantEdited => ({ product, before: variantOf(mNegro, stockBefore), after: variantOf(mNegro, stockAfter) });
const storefront: StorefrontState = { currency: "PEN", catalog: { kind: "hidden_without_link" } };

function setup(overrides: Partial<EditVariantCapabilityPorts> = {}, result: Result<AssistantVariantEdited, EditVariantForAssistantError> = ok(edited(2, 5))) {
  const ports: EditVariantCapabilityPorts = {
    edit: async () => result, describe: async () => ok(storefront),
    readPlaces: async () => ok({ enabled: false, mainWarehouse: { id: "w-main", name: "Principal" } }),
    stockByWarehouse: async () => ok([]), transaction: async (_company, work) => work(), recordWrite: async () => ok(null),
    storeUrl: (sub, path) => `https://${sub}.test${path ?? ""}`, appLink: (id) => `https://app.test/products/${id}`, display,
    clock: () => new Date("2026-12-10T12:00:00.000Z"), newId: () => "audit-1", ...overrides,
  };
  return createEditVariantToolDependencies(ports);
}

const events = (spy: Readonly<{ mock: Readonly<{ calls: readonly (readonly unknown[])[] }> }>, name: string) => spy.mock.calls.map(([fields]) => fields as Record<string, unknown>).filter((fields) => fields.event === name);
const logs = () => vi.spyOn(log, "info").mockImplementation(() => undefined);

afterEach(() => vi.restoreAllMocks());

describe("editar_variante logs", () => {
  test("logs the written event with the audit id after a changed call", async () => {
    const spy = logs();
    await setup().edit(request({ stock: 5 }), access);
    expect(events(spy, "assistant_product_written")).toEqual([expect.objectContaining({
      companyId: access.companyId, connectionId: access.connectionId, tool: "editar_variante", productId, variantId: mNegro, auditId: "audit-1", changedFields: ["stock"], replayed: false,
    })]);
    expect(events(spy, "assistant_product_write_unchanged")).toEqual([]);
  });

  test("logs the written event when the write committed but the answer could not be built", async () => {
    const spy = logs();
    const down = setup({ describe: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) },
      ok({ product: { ...product, variants: product.variants.map((v) => ({ ...v, status: "inactive" as const })) } as never, before: variantOf(mNegro, 2), after: variantOf(mNegro, 2, "inactive") }));
    const result = await down.edit(request({ active: false }), access);
    expect(result).toMatchObject({ success: false, error: { code: "APPLIED_WITHOUT_ANSWER" } });
    expect(events(spy, "assistant_product_written")).toEqual([expect.objectContaining({ productId, variantId: mNegro, auditId: "audit-1", changedFields: ["active"] })]);
  });

  test("logs no written event when the audit could not be recorded", async () => {
    const spy = logs();
    const failing = setup({ recordWrite: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(await failing.edit(request({ stock: 5 }), access)).toMatchObject({ success: false, error: { code: "FAILURE" } });
    expect(events(spy, "assistant_product_written")).toEqual([]);
  });

  test("logs the unchanged event with product and variant for a repeated stock", async () => {
    const spy = logs();
    await setup({}, ok(edited(5, 5))).edit(request({ stock: 5 }), access);
    expect(events(spy, "assistant_product_write_unchanged")).toEqual([expect.objectContaining({ companyId: access.companyId, connectionId: access.connectionId, tool: "editar_variante", productId, variantId: mNegro })]);
    expect(events(spy, "assistant_product_written")).toEqual([]);
  });

  test("logs the rejected event with the price reasons and writes nothing", async () => {
    const spy = logs();
    const edit = vi.fn();
    const result = await setup({ edit }).edit(request({ price: "10.999", purchasePrice: "abc" }), access);
    expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(edit).not.toHaveBeenCalled();
    expect(events(spy, "assistant_product_write_rejected")).toEqual([expect.objectContaining({
      tool: "editar_variante", errorCode: "INVALID_INPUT", reasons: ["INVALID_PRECISION", "INVALID_PRICE"], issueCount: 2, refusedLinks: 0, orphanedImages: 0,
    })]);
  });

  test("logs the rejected event with the reasons of a refused edit", async () => {
    const spy = logs();
    const refused = setup({}, err({ code: "ASSISTANT_INVALID", message: "x", issues: [{ reason: "DUPLICATE_SKU", field: "sku" }, { reason: "DUPLICATE_SKU", field: "sku" }] }));
    expect(await refused.edit(request({ newSku: "X" }), access)).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    expect(events(spy, "assistant_product_write_rejected")).toEqual([expect.objectContaining({ errorCode: "INVALID_INPUT", reasons: ["DUPLICATE_SKU"], issueCount: 1 })]);
  });

  test.each([
    ["PRODUCT_NOT_FOUND"], ["VARIANT_NOT_FOUND"], ["VARIANT_AMBIGUOUS"], ["PRODUCT_WITHOUT_OPTIONS"],
  ] as const)("logs the rejected event for %s", async (code) => {
    const spy = logs();
    await setup({}, err({ code, message: code })).edit(request({ stock: 5 }), access);
    expect(events(spy, "assistant_product_write_rejected")).toEqual([expect.objectContaining({ errorCode: code, reasons: [], issueCount: 0 })]);
  });

  test("answers a malformed product id as not found without opening the transaction and logs the rejection", async () => {
    const spy = logs();
    const transaction = vi.fn();
    const result = await setup({ transaction: transaction as never }).edit(request({ stock: 5 }, "M / Negro", "no-es-un-id"), access);
    expect(result).toEqual({ success: false, error: { code: "NOT_FOUND", message: "Ese producto no está en tu tienda. Búscalo con Buscar productos." } });
    expect(transaction).not.toHaveBeenCalled();
    expect(events(spy, "assistant_product_write_rejected")).toEqual([expect.objectContaining({ errorCode: "PRODUCT_NOT_FOUND" })]);
  });

  test("logs no rejection for a persistence failure", async () => {
    const spy = logs();
    const result = await setup({}, err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" })).edit(request({ stock: 5 }), access);
    expect(result).toMatchObject({ success: false, error: { code: "FAILURE" } });
    expect(events(spy, "assistant_product_write_rejected")).toEqual([]);
  });

  test("never logs names, SKUs or prices", async () => {
    const spy = logs();
    await setup({}, err({ code: "ASSISTANT_INVALID", message: "x", issues: [{ reason: "DUPLICATE_SKU", field: "sku" }] })).edit(request({ newSku: "SECRET-SKU", price: "64.90" }), access);
    await setup().edit(request({ stock: 5, price: "64.90", newSku: "SECRET-SKU" }), access);
    const text = JSON.stringify(spy.mock.calls);
    for (const secret of ["SECRET-SKU", "64.90", "Polo", "M / Negro"]) expect(text).not.toContain(secret);
    void mAzul;
  });
});
