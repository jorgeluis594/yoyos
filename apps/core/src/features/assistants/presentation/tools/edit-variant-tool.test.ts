import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { EditVariantAnswerSource, EditVariantRequest } from "@core/src/features/assistants/application/edit-variant-by-assistant";
import type { AuditableVariant } from "@core/src/features/assistants/domain/write-diff-variant";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import { checkToolModules, maxToolOutputBytes } from "@core/src/features/assistants/presentation/tool-registry";
import { createEditVariantTool, type EditVariantInput } from "@core/src/features/assistants/presentation/tools/edit-variant-tool";
import { isImpersonal } from "@core/src/features/assistants/presentation/tools/product-writes-texts";

const productId = "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0003";
const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "u" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  ...auditAccessData, scopes: ["products:read", "products:write"], lastUsedAt: null,
};
const variant: AuditableVariant = { id: "v1", label: "Rojo / M", sku: "BL-RM", currency: "PEN", salePriceCents: 5990, purchasePriceCents: 3000, stock: 2, active: true };
const source = (after: Partial<AuditableVariant>, overrides: Partial<EditVariantAnswerSource> = {}): EditVariantAnswerSource => ({
  product: { id: productId, name: "Blusa lino", hasOptions: true }, before: variant, after: { ...variant, ...after }, changed: true, customerLink: null, lastActiveVariantGone: null, ...overrides,
});

function setup(answer: EditVariantAnswerSource) {
  const requests: EditVariantRequest[] = [];
  const tool = createEditVariantTool({ appLink: (id) => `https://app.test/products/${id}`, edit: async (request) => { requests.push(request); return ok(answer); } });
  const run = (input: unknown) => tool.run(tool.inputSchema.parse(input), access);
  return { tool, run, requests };
}

const outputOf = async (run: ReturnType<typeof setup>["run"], input: unknown) => {
  const result = await run(input);
  if (!result.success) throw new Error(result.error.message);
  return result.data.output;
};

describe("editar_variante", () => {
  test("answers stock before and after with the count found under the lock", async () => {
    const { run, requests } = setup(source({ stock: 5 }));
    const output = await outputOf(run, { producto: productId, variante: "m / rojo", stock: 5 });
    expect(output.resumen).toEqual(["Blusa lino Rojo / M: stock 2 → 5."]);
    expect(output.producto).toEqual({ id: productId, nombre: "Blusa lino", enlace_yoyos: `https://app.test/products/${productId}`, enlace_cliente: null });
    expect(requests).toEqual([{ ref: { kind: "combination", productId, combination: "m / rojo" }, changes: { stock: 5 } }]);
  });

  test("answers each changed field on its own line", async () => {
    const { run } = setup(source({ salePriceCents: 6490, purchasePriceCents: null, sku: null, stock: 0, active: false }));
    const output = await outputOf(run, { sku: "BL-RM", precio: "64.90", precio_compra: null, nuevo_sku: null, stock: 0, activa: "no" });
    expect(output.resumen).toEqual([
      "Blusa lino Rojo / M: precio S/ 59.90 → S/ 64.90.", "Blusa lino Rojo / M: precio de compra S/ 30.00 → sin precio de compra.", "Blusa lino Rojo / M: SKU BL-RM → sin SKU.",
      "Blusa lino Rojo / M: stock 2 → 0.", "Blusa lino Rojo / M: a la venta → desactivada.",
    ]);
  });

  test("finds the variant by SKU and sends the changes as given", async () => {
    const { run, requests } = setup(source({ stock: 5 }));
    await run({ sku: " BL-RM ", precio: 64.9, nuevo_sku: "BL-RM2", activa: "sí" });
    expect(requests).toEqual([{ ref: { kind: "sku", sku: "BL-RM" }, changes: { price: 64.9, newSku: "BL-RM2", active: true } }]);
  });

  test("answers no change for a repeated stock", async () => {
    const { run } = setup(source({}, { changed: false }));
    const output = await outputOf(run, { producto: productId, variante: "Rojo / M", stock: 2, precio: "59.90" });
    expect(output.resumen).toEqual(["No había nada que cambiar: Rojo / M ya tenía precio S/ 59.90 y stock 2."]);
    expect(output.avisos).toEqual([]);
  });

  test("names the product alone when it has no options", async () => {
    const { run } = setup({ ...source({ stock: 5 }), product: { id: productId, name: "Blusa lino", hasOptions: false } });
    expect((await outputOf(run, { producto: productId, stock: 5 })).resumen).toEqual(["Blusa lino: stock 2 → 5."]);
  });

  test("adds the units in stock when deactivating a variant with stock", async () => {
    const { run } = setup(source({ active: false }));
    expect((await outputOf(run, { producto: productId, variante: "Rojo / M", activa: "no" })).avisos).toEqual(["Tiene 2 unidades en stock."]);
    const single = setup(source({ active: false, stock: 1 }));
    expect((await outputOf(single.run, { producto: productId, variante: "Rojo / M", activa: "no" })).avisos).toEqual(["Tiene 1 unidad en stock."]);
    const empty = setup(source({ active: false, stock: 0 }));
    expect((await outputOf(empty.run, { producto: productId, variante: "Rojo / M", activa: "no" })).avisos).toEqual([]);
  });

  test("names Nueva venta and the catalog when the last active variant leaves a published catalog", async () => {
    const { run } = setup(source({ active: false, stock: 0 }, { lastActiveVariantGone: "sale_and_catalog" }));
    expect((await outputOf(run, { producto: productId, variante: "Rojo / M", activa: "no" })).avisos).toEqual(["Blusa lino ya no tiene variantes a la venta: salió de Nueva venta y del catálogo."]);
  });

  test("names only Nueva venta when the product was hidden", async () => {
    const { run } = setup(source({ active: false, stock: 0 }, { lastActiveVariantGone: "sale" }));
    expect((await outputOf(run, { producto: productId, variante: "Rojo / M", activa: "no" })).avisos).toEqual(["Blusa lino ya no tiene variantes a la venta: salió de Nueva venta."]);
  });

  test("answers an unknown or malformed product as not found without calling the write", async () => {
    const { run, requests } = setup(source({ stock: 5 }));
    expect(await run({ producto: "no-es-un-id", stock: 5 })).toEqual({ success: false, error: { code: "NOT_FOUND", message: "Ese producto no está en tu tienda. Búscalo con Buscar productos." } });
    expect(requests).toEqual([]);
  });

  test("returns the refusals of the write unchanged", async () => {
    const refusal = { code: "INVALID_INPUT", message: "El SKU X ya lo usa otra variante de tu tienda. No se guardó nada." } as const;
    const tool = createEditVariantTool({ appLink: () => "", edit: async () => err(refusal) });
    expect(await tool.run(tool.inputSchema.parse({ producto: productId, nuevo_sku: "X" }), access)).toEqual({ success: false, error: refusal });
  });

  test.each([
    [{ stock: 5 }, "con producto"], [{ producto: productId, sku: "A", stock: 5 }, "con producto"], [{ sku: "A", variante: "M", stock: 5 }, "variante necesita producto"],
    [{ producto: productId }, "al menos un cambio"], [{ producto: productId, stock: -1 }, "stock"], [{ producto: productId, stock: 1.5 }, "stock"],
    [{ producto: productId, activa: "tal vez" }, "activa"], [{ producto: productId, nuevo_sku: "" }, "null"], [{ producto: productId, stock: 1, categoria: "x" }, "categoria"],
    [{ producto: productId, precio: [] }, "precio"],
  ])("refuses the input %j", (input, fragment) => {
    const { tool } = setup(source({}));
    const parsed = tool.inputSchema.safeParse(input);
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain(fragment);
  });

  test("accepts prices as text or number and null to clear", () => {
    const { tool } = setup(source({}));
    const parsed = tool.inputSchema.parse({ producto: productId, precio: "59,90", precio_compra: null, nuevo_sku: null } satisfies Record<string, unknown>) as EditVariantInput;
    expect(parsed).toMatchObject({ precio: "59,90", precio_compra: null, nuevo_sku: null });
  });

  test("answers in an impersonal voice", async () => {
    const texts = [
      ...(await outputOf(setup(source({ salePriceCents: 100, purchasePriceCents: null, sku: null, stock: 0, active: false }, { lastActiveVariantGone: "sale_and_catalog" })).run, { producto: productId, stock: 0 })).resumen,
      ...(await outputOf(setup(source({}, { changed: false })).run, { producto: productId, stock: 2 })).resumen,
      ...(await outputOf(setup(source({ active: false }, { lastActiveVariantGone: "sale" })).run, { producto: productId, activa: "no" })).avisos,
    ];
    expect(texts.every(isImpersonal)).toBe(true);
    expect(isImpersonal(setup(source({})).tool.description)).toBe(true);
  });

  test("editar_variante worst-case output stays within 24 KB", () => {
    const { tool } = setup(source({}));
    for (const sample of tool.sampleOutputs) {
      expect(tool.outputSchema.safeParse(sample).success).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(sample))).toBeLessThanOrEqual(maxToolOutputBytes);
    }
    const violations = checkToolModules([{ access: "write", scopes: ["products:read", "product_photos:read", "products:write"], instructions: "Las herramientas cambian productos.", failureMessage: "No se aplicó nada.", answerFailureMessage: "Se aplicó.", tools: [tool] }]);
    expect(violations).toEqual([]);
  });
});
