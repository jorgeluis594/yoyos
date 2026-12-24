import { describe, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import type { StorePlaces } from "@core/src/features/assistants/domain/places";
import { createSalesSummaryTool } from "@core/src/features/assistants/presentation/tools/sales-summary-tool";
import { display } from "@core/src/features/assistants/presentation/display";
import { createEditVariantTool } from "@core/src/features/assistants/presentation/tools/edit-variant-tool";
import type { SalesStep } from "@core/src/composition/assistant-sales-capabilities";
import { createSalesSummaryDependencies, type SalesSummaryPorts } from "@core/src/composition/assistant-sales-summary-capabilities";
import { createProductSalesTools, type ProductSalesPorts } from "@core/src/composition/assistant-product-sales-capabilities";
import { createProductToolsDependencies, type ProductCapabilityPorts } from "@core/src/composition/assistant-product-capabilities";
import { createEditVariantToolDependencies, type EditVariantCapabilityPorts } from "@core/src/composition/assistant-edit-variant-capabilities";
import { productWritesInstructions } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { editVariantDescription } from "@core/src/features/assistants/presentation/tools/edit-variant-texts";
import { mNegro, productId, shirts } from "@core/src/features/products/application/variant-action-fixtures";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "u" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  ...auditAccessData, scopes: ["orders:read", "products:read", "products:write"], lastUsedAt: null,
};
const principal = { id: "w1", name: "Principal" }, surco = { id: "w2", name: "Surco" };
const places: StorePlaces = {
  enabled: true, mainWarehouse: principal, warehouses: [principal, surco],
  branches: [{ id: "b1", name: "Principal", isMain: true, warehouse: principal }, { id: "b2", name: "Miraflores", isMain: false, warehouse: surco }],
};
const readPlaces = async () => ok(places);
const store = async () => ok({ currency: "PEN" as const, catalog: { kind: "hidden_without_link" as const } });
const salesRead = ((_operation: unknown, _access: unknown, _days: number, work: (step: SalesStep) => Promise<unknown>) => work((_name, _bound, read) => read())) as unknown as ProductSalesPorts["salesRead"];
const noSales = { current: [], previous: [], pendingReports: { reports: 0, orders: 0 }, storeHasOrders: true };

async function runTool(tool: { inputSchema: { parse: (raw: unknown) => unknown }; run: (input: never, access: AssistantAccess) => Promise<unknown> }, raw: unknown) {
  return tool.run(tool.inputSchema.parse(raw) as never, access);
}

function summaryTool() {
  const summarizeSales = vi.fn<SalesSummaryPorts["summarizeSales"]>(async () => ok(noSales));
  const tool = createSalesSummaryTool(createSalesSummaryDependencies({ salesRead: salesRead as unknown as SalesSummaryPorts["salesRead"], readPlaces, describeStore: store, summarizeSales, clock: () => new Date("2026-11-05T15:00:00Z") }));
  return { tool, summarizeSales };
}

describe("the sales tools by branch", () => {
  test("reads the summary of the named branch and names it", async () => {
    const { tool, summarizeSales } = summaryTool();
    expect(await runTool(tool, { sucursal: "miraflores" })).toMatchObject({ success: true, data: { output: { sucursal: "Miraflores" } } });
    expect(summarizeSales).toHaveBeenCalledWith(expect.objectContaining({ branchId: "b2" }), expect.anything());
  });

  test("answers an unknown branch with the list of branches and reads no sale", async () => {
    const { tool, summarizeSales } = summaryTool();
    expect(await runTool(tool, { sucursal: "Gamarra" })).toEqual({ success: false, error: { code: "INVALID_INPUT", message: 'La tienda no tiene la sucursal "Gamarra". Sucursales: Principal, Miraflores.' } });
    expect(summarizeSales).not.toHaveBeenCalled();
  });

  test("ranks and lists what did not sell in the branch, with the stock of its warehouse", async () => {
    const soldVariants = vi.fn<ProductSalesPorts["soldVariants"]>(async () => ok({ variants: [], currencies: [] }));
    const saleDates = vi.fn<ProductSalesPorts["saleDates"]>(async () => ok([{ variantId: "v1", soldInWindow: false, lastBefore: null, firstAfter: null }]));
    const listStocked = vi.fn<ProductSalesPorts["listStocked"]>(async () => ok({ storeHasProducts: true, matching: 1, withStock: 1, checked: [{
      id: productId, name: "Polo", createdAt: new Date("2026-01-01T12:00:00Z"), variantIds: ["v1"], stock: { total: 3, soldOut: 0, low: 1, onlyLevel: "low" as const } }] }));
    const [bestSellers, unsold] = createProductSalesTools({
      salesRead, describeStore: store, soldVariants, saleDates, describeVariants: async () => ok([]), readPlaces, listStocked,
      appLink: (id) => id, clock: () => new Date("2026-11-05T15:00:00Z"),
    });

    expect(await runTool(bestSellers!, { sucursal: "Miraflores" })).toMatchObject({ success: true, data: { output: { sucursal: "Miraflores" } } });
    expect(soldVariants).toHaveBeenCalledWith(expect.objectContaining({ branchId: "b2" }), expect.anything());

    expect(await runTool(unsold!, { sucursal: "Miraflores" })).toMatchObject({ success: true, data: { output: { sucursal: "Miraflores", stock_nota: "El stock es el de hoy en el almacén Surco." } } });
    expect(listStocked).toHaveBeenLastCalledWith(expect.anything(), ["w2"]);
    expect(saleDates).toHaveBeenLastCalledWith(expect.objectContaining({ branchId: "b2" }), expect.anything());

    await runTool(unsold!, {});
    expect(listStocked).toHaveBeenLastCalledWith(expect.anything(), ["w1", "w2"]);
    expect(saleDates.mock.lastCall![0]).not.toHaveProperty("branchId");
  });
});

describe("the stock tools by warehouse", () => {
  test("Ver producto gives the units of each warehouse of the store", async () => {
    const variants = [{ id: "v1", productId, combination: {}, salePrice: { amount: 39.9, currency: "PEN" }, volumePrices: [], photoId: null, qrCode: "q", status: "active", stock: { variantId: "v1", quantity: 3 } }];
    const found = { id: productId, name: "Polo", photoIds: [], currency: "PEN", hidden: false, options: [], variants };
    const stockByWarehouse = vi.fn<ProductCapabilityPorts["stockByWarehouse"]>(async () => ok([{ variantId: "v1", units: [{ warehouseId: "w1", quantity: 3 }, { warehouseId: "w2", quantity: 0 }] }] as never));
    const deps = createProductToolsDependencies({
      snapshot: async (work) => work(), describe: store, readPlaces, stockByWarehouse,
      find: async () => ok({ product: found, searchedVariantId: null, categories: [], photoSources: new Map() } as never),
      search: async () => ok({ items: [], page: 1, total: 0, storeHasProducts: true }), listCategories: async () => ok([]),
      photoUrl: async () => null, storeUrl: () => "", appLink: () => "", slots: 1, slotWaitMs: 20,
    });

    const answer = await deps.find({ by: "id", id: productId }, access);

    expect(stockByWarehouse).toHaveBeenCalledWith(productId, ["w1", "w2"]);
    expect(answer).toMatchObject({ success: true, data: { product: { warehouses: ["Principal", "Surco"], variants: [{ byWarehouse: [{ warehouse: "Principal", stock: 3 }, { warehouse: "Surco", stock: 0 }] }] } } });
  });

  function editTool({ counted = 5, elsewhere = 0, active = true, enabled = true } = {}) {
    const product = shirts();
    const at = (quantity: number, status = "active") => ({ ...product.variants.find((variant) => variant.id === mNegro)!, status, stock: { variantId: mNegro, quantity } });
    const edit = vi.fn<EditVariantCapabilityPorts["edit"]>(async () => ok({ product, before: at(2), after: at(counted, active ? "active" : "inactive") } as never));
    const recordWrite = vi.fn<EditVariantCapabilityPorts["recordWrite"]>(async () => ok(null));
    const stockByWarehouse = vi.fn<EditVariantCapabilityPorts["stockByWarehouse"]>(async () => ok([{ variantId: mNegro, units: [{ warehouseId: "w1", quantity: elsewhere }, { warehouseId: "w2", quantity: counted }] }] as never));
    const tool = createEditVariantTool(createEditVariantToolDependencies({
      edit, stockByWarehouse, recordWrite, describe: store, transaction: async (_company, work) => work(),
      readPlaces: enabled ? readPlaces : async () => ok({ enabled: false as const, mainWarehouse: principal }),
      storeUrl: () => "", appLink: (id) => id, display, clock: () => new Date(), newId: () => "audit-1",
    }));
    return { tool, edit, recordWrite, stockByWarehouse };
  }
  const change = { producto: productId, variante: "M / Negro", stock: 5 };

  test("changes no stock without a warehouse when there are several, and lists them", async () => {
    const { tool, edit } = editTool();
    expect(await runTool(tool, change)).toEqual({ success: false, error: { code: "INVALID_INPUT", message: "La tienda tiene varios almacenes: indica almacen. Almacenes: Principal, Surco. No se cambió nada." } });
    expect(edit).not.toHaveBeenCalled();
  });

  test("counts the stock in the named warehouse and names it", async () => {
    const { tool, edit } = editTool();
    const answer = await runTool(tool, { ...change, almacen: "surco" }) as { data: { output: { resumen: string[] } } };
    expect(answer.data.output.resumen[0]).toContain("stock en el almacén Surco 2 → 5.");
    expect(edit).toHaveBeenCalledWith(expect.anything(), access.userId, { warehouseId: "w2", scope: ["w2"] });
  });

  const warnings = async (tool: ReturnType<typeof editTool>["tool"], raw: object) => ((await runTool(tool, raw)) as { data: { output: { avisos: string[] } } }).data.output.avisos;

  test("audits the warehouse the count is of, and none in a store without warehouses", async () => {
    const withPlaces = editTool();
    await runTool(withPlaces.tool, { ...change, almacen: "surco" });
    expect(withPlaces.recordWrite.mock.lastCall![0].changes).toEqual([{ field: "stock", before: 2, after: 5, warehouse: { id: "w2", name: "Surco" } }]);

    const without = editTool({ enabled: false });
    await runTool(without.tool, change);
    expect(without.recordWrite.mock.lastCall![0].changes).toStrictEqual([{ field: "stock", before: 2, after: 5 }]);
  });

  test("warns a deactivation with the units of all the warehouses, not only the counted one", async () => {
    const deactivate = { ...change, stock: 0, activa: "no", almacen: "Surco" };
    expect(await warnings(editTool({ counted: 0, elsewhere: 10, active: false }).tool, deactivate)).toContain("Tiene 10 unidades en stock.");
    expect(await warnings(editTool({ counted: 0, elsewhere: 0, active: false }).tool, deactivate)).not.toContainEqual(expect.stringContaining("en stock"));

    const without = editTool({ counted: 3, active: false, enabled: false });
    expect(await warnings(without.tool, { ...change, stock: 3, activa: "no" })).toContain("Tiene 3 unidades en stock.");
    expect(without.stockByWarehouse).not.toHaveBeenCalled();
  });

  test("takes a warehouse only together with a stock count", () => {
    expect(editTool().tool.inputSchema.safeParse({ producto: productId, precio: 10, almacen: "Surco" }).success).toBe(false);
  });
});

describe("the write instructions about stock", () => {
  test("say the count and its «antes» are of one warehouse, not the total", () => {
    expect(productWritesInstructions).toContain("Si la tienda usa almacenes, stock y «antes» son de un solo almacén y no el total de la tienda");
    expect(productWritesInstructions).toContain("stock_por_almacen de ver_producto, 0 si no aparece");
    expect(editVariantDescription).toContain("Con almacenes, el «antes» del stock es el de ese almacén");
  });
});
