import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { ProjectableOrder } from "@core/src/features/assistants/domain/order-projection";
import { createOrderToolsModule, type OrderToolsDependencies } from "@core/src/features/assistants/presentation/tools/orders-tools";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId,
  connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId, ...auditAccessData, scopes: ["orders:read"], lastUsedAt: null,
};
const pen = (amount: number) => ({ amount, currency: "PEN" });
const order = (number: number, overrides: Partial<ProjectableOrder> = {}): ProjectableOrder => ({
  number, id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`, createdAt: new Date("2026-10-30T15:00:00Z"), scheduledDispatchDate: null, shippedAt: null, deliveredAt: null,
  completedAt: null, cancelled: false, fromCatalog: false, buyer: { name: "Carla Pérez", phone: "987654789" },
  items: [{ variantId: "v", productName: "Camisa", variantAttributes: {}, quantity: 1, unitPrice: pen(80), subtotal: pen(80) }], payments: [], delivery: null,
  deliveryStatus: "pending", itemsTotal: pen(80), deliveryCharge: pen(0), extraFeeCharge: pen(0), total: pen(80), ...overrides,
});
const couriers = [{ id: "c-olva", name: "Olva Courier" }, { id: "c-shalom", name: "Shalom" }, { id: "c-shalom-2", name: "Shalom Express" }];

function setup(overrides: Partial<OrderToolsDependencies> = {}) {
  const deps: OrderToolsDependencies = {
    clock: () => new Date("2026-10-31T04:30:00Z"), link: (id) => `https://app.yoyos.lat/orders/${id}`,
    listOrders: vi.fn(async () => ok({ items: [order(1001)], page: 1, total: 1 })),
    hasAnyOrder: vi.fn(async () => ok(true)),
    listCouriers: vi.fn(async () => ok(couriers)),
    findOrder: vi.fn(async (number: number) => ok({ order: order(number), stock: { stockDue: null }, readiness: null })),
    summarizeUnpaid: vi.fn(async () => ok({ count: 0, withPendingReport: 0, owed: [] })),
    listDispatchQueue: vi.fn(async () => ok({ entries: [], page: 1, total: 0, summary: { overdue: 0, overdueReady: 0, today: 0, todayReady: 0 }, undatedPending: 0 })),
    ...overrides,
  };
  const module = createOrderToolsModule(deps);
  const tool = (name: string) => module.tools.find((candidate) => candidate.name === name)!;
  const call = async (name: string, input: unknown) => {
    const parsed = tool(name).inputSchema.safeParse(input);
    if (!parsed.success) return { parsed } as const;
    return { parsed, run: await tool(name).run(parsed.data, access) } as const;
  };
  return { deps, module, tool, call };
}

describe("buscar_pedidos", () => {
  test("lists exactly the two tools of the orders scope", () => {
    expect(setup().module.tools.map((tool) => tool.name)).toEqual(["buscar_pedidos", "ver_pedido"]);
    expect(setup().module).toMatchObject({ scopes: ["orders:read"], access: "read" });
  });

  test("states today's Lima date in every list", async () => {
    const { call } = setup();
    for (const input of [{}, { pago: "por cobrar" }, { orden: "despacho" }]) {
      const answer = await call("buscar_pedidos", input);
      expect(answer.run?.success && answer.run.data.output).toMatchObject({ hoy: "Hoy es 30/10/2026" });
    }
  });

  test("refuses an end date before the start date naming both dates", async () => {
    const { call, deps } = setup();
    const answer = await call("buscar_pedidos", { creado_desde: "2026-10-07", creado_hasta: "2026-10-01" });
    expect(answer.run).toEqual({ success: false, error: { code: "INVALID_INPUT", message: "La fecha final (2026-10-01) es anterior a la inicial (2026-10-07)." } });
    expect(deps.listOrders).not.toHaveBeenCalled();
  });

  test("refuses a date in another format or page 0 with the remedy", async () => {
    const { call } = setup();
    expect((await call("buscar_pedidos", { creado_desde: "30/10/2026" })).parsed.success).toBe(false);
    expect((await call("buscar_pedidos", { creado_desde: "2026-02-31" })).parsed.success).toBe(false);
    expect((await call("buscar_pedidos", { pagina: 0 })).parsed.success).toBe(false);
    expect((await call("buscar_pedidos", { entrega: "despachada" })).parsed.success).toBe(false);
    expect((await call("buscar_pedidos", { telefono: "987654789" })).parsed.success).toBe(false);
  });

  test("words every refusal of the input in Spanish", async () => {
    const { call } = setup();
    const messages = async (name: string, input: unknown) => { const { parsed } = await call(name, input); return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message); };
    expect(await messages("buscar_pedidos", { texto: "x".repeat(121) })).toEqual(["texto admite como máximo 120 caracteres."]);
    expect(await messages("buscar_pedidos", { pago: "debe" })).toEqual(['pago admite "por cobrar" o "pagado".']);
    expect(await messages("buscar_pedidos", { entrega: "despachada" })).toEqual(['entrega admite "pendiente", "enviada" o "entregada".']);
    expect(await messages("buscar_pedidos", { courier: "" })).toEqual(["courier no puede estar vacío."]);
    expect(await messages("buscar_pedidos", { courier: 5 })).toEqual(["courier debe ser un texto."]);
    expect(await messages("buscar_pedidos", { telefono: "987654789" })).toEqual(["No existe el campo telefono. Usa solo los campos de la herramienta."]);
    expect(await messages("ver_pedido", {})).toEqual(["Indica el número del pedido, por ejemplo 1001 o #1001."]);
  });

  test("turns whole Lima days into inclusive instants", async () => {
    const { call, deps } = setup();
    await call("buscar_pedidos", { creado_desde: "2026-10-01", creado_hasta: "2026-10-07" });
    expect(deps.listOrders).toHaveBeenCalledWith(expect.objectContaining({ createdFrom: new Date("2026-10-01T05:00:00Z"), createdBefore: new Date("2026-10-08T05:00:00Z") }), access);
  });

  test("refuses an unknown courier listing the store's couriers", async () => {
    const { call } = setup();
    const answer = await call("buscar_pedidos", { courier: "Olba" });
    expect(answer.run).toEqual({ success: false, error: { code: "INVALID_INPUT", message: 'Tu tienda no tiene el courier "Olba". Couriers: Olva Courier, Shalom, Shalom Express.' } });
  });

  test("finds a disabled courier that still has orders by an exact, accent-insensitive or unique partial name", async () => {
    const { call, deps } = setup();
    await call("buscar_pedidos", { courier: "shalom" });
    expect(deps.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ courierId: "c-shalom" }), access);
    await call("buscar_pedidos", { courier: "OLVA" });
    expect(deps.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ courierId: "c-olva" }), access);
    expect((await call("buscar_pedidos", { courier: "Sha" })).run).toMatchObject({ success: false, error: { message: expect.stringContaining("varios") } });
  });

  test("tells a store without orders from a search without matches", async () => {
    const empty = { items: [], page: 1, total: 0 };
    const withOrders = setup({ listOrders: vi.fn(async () => ok(empty)), hasAnyOrder: vi.fn(async () => ok(true)) });
    expect((await withOrders.call("buscar_pedidos", { entrega: "entregada" })).run).toMatchObject({ success: true, data: { empty: true, output: { mensaje: "No hay pedidos con esos filtros.", pedidos: [] } } });
    const without = setup({ listOrders: vi.fn(async () => ok(empty)), hasAnyOrder: vi.fn(async () => ok(false)) });
    expect((await without.call("buscar_pedidos", { entrega: "entregada" })).run).toMatchObject({ data: { output: { mensaje: "Tu tienda todavía no tiene pedidos." } } });
    const unfiltered = setup({ listOrders: vi.fn(async () => ok(empty)) });
    expect((await unfiltered.call("buscar_pedidos", {})).run).toMatchObject({ data: { output: { mensaje: "Tu tienda todavía no tiene pedidos." } } });
    expect(unfiltered.deps.hasAnyOrder).not.toHaveBeenCalled();
  });

  test("never answers a failed read as an empty list", async () => {
    const { call } = setup({ listOrders: vi.fn(async () => err({ code: "FAILURE" as const, message: "No pudimos leer tus pedidos en este momento. Inténtalo de nuevo en unos segundos." })) });
    expect((await call("buscar_pedidos", {})).run).toMatchObject({ success: false, error: { code: "FAILURE" } });
  });

  test("excludes cancelled orders unless asked, and a payment filter makes the flag irrelevant", async () => {
    const { call, deps } = setup();
    await call("buscar_pedidos", {});
    expect(deps.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ excludeCancelled: true }), access);
    await call("buscar_pedidos", { incluir_cancelados: true });
    expect(deps.listOrders).toHaveBeenLastCalledWith(expect.objectContaining({ excludeCancelled: false }), access);
    expect(setup().tool("buscar_pedidos").description).toContain("se ignora cuando das pago");
  });

  test("offers the next page when there are more orders", async () => {
    const { call } = setup({ listOrders: vi.fn(async () => ok({ items: [order(1001)], page: 1, total: 41 })) });
    expect((await call("buscar_pedidos", {})).run).toMatchObject({ data: { output: { total: 41, hay_mas: "hay más: pide la página 2" } } });
  });
});

describe("ver_pedido", () => {
  test("accepts 1001 and #1001 as the same order number", async () => {
    const { call, deps } = setup();
    await call("ver_pedido", { numero: "1001" });
    await call("ver_pedido", { numero: "#1001" });
    expect(vi.mocked(deps.findOrder).mock.calls.map(([number]) => number)).toEqual([1001, 1001]);
    expect((await call("ver_pedido", { numero: "mil" })).parsed.success).toBe(false);
  });

  test("answers the same sentence for an unknown number, another store's number and an unconfirmed catalog order", async () => {
    const { call } = setup({ findOrder: vi.fn(async () => err({ code: "NOT_FOUND" as const, message: "" })) });
    expect((await call("ver_pedido", { numero: "#1042" })).run).toEqual({ success: false, error: { code: "NOT_FOUND", message: "No hay un pedido #1042 en tu tienda." } });
  });
});

describe("an order waiting for stock", () => {
  test.each([["ship", "enviar"], ["deliver", "entregar"]] as const)("names its warehouse in the %s readiness", async (operation, verb) => {
    const readiness = { kind: "blocked" as const, operation, reason: { code: "STOCK_WAITING" as const, variantIds: ["v"], warehouse: "Miraflores" } };
    const { call } = setup({ findOrder: vi.fn(async () => ok({ order: order(1001), stock: { stockDue: { kind: "waiting" as const } }, readiness })) });
    expect((await call("ver_pedido", { numero: "1001" })).run).toMatchObject({ success: true, data: { output: { preparacion: { listo: false, texto: `Para ${verb} falta stock de Camisa en el almacén Miraflores.` } } } });
  });
});

describe("buscar_pedidos with pago «por cobrar»", () => {
  const owing = () => vi.fn(async () => ok({ count: 2, withPendingReport: 1, owed: [pen(150)] }));

  test("summarizes everything the filters match, not the page, and counts reported payments", async () => {
    const { call, deps } = setup({ summarizeUnpaid: owing(), listOrders: vi.fn(async () => ok({ items: [order(1060, { total: pen(100) })], page: 1, total: 2 })) });
    const answer = await call("buscar_pedidos", { pago: "por cobrar", texto: "carla" });
    expect(answer.run).toMatchObject({ data: { output: { resumen: "2 pedidos, S/ 150.00 por cobrar. 1 tiene un pago por revisar", total: 2 } } });
    expect(deps.summarizeUnpaid).toHaveBeenCalledWith(expect.objectContaining({ search: "carla", view: "unpaid" }), access);
  });

  test("reads no summary for another search", async () => {
    const { call, deps } = setup();
    await call("buscar_pedidos", { pago: "pagado" });
    expect(deps.summarizeUnpaid).not.toHaveBeenCalled();
    expect(deps.listDispatchQueue).not.toHaveBeenCalled();
  });

  test("answers No tienes pedidos por cobrar only when nothing else narrows the search", async () => {
    const nothing = { listOrders: vi.fn(async () => ok({ items: [], page: 1, total: 0 })) };
    expect((await setup(nothing).call("buscar_pedidos", { pago: "por cobrar" })).run).toMatchObject({ data: { empty: true, output: { mensaje: "No tienes pedidos por cobrar." } } });
    expect((await setup(nothing).call("buscar_pedidos", { pago: "por cobrar", texto: "carla" })).run).toMatchObject({ data: { output: { mensaje: "No hay pedidos con esos filtros." } } });
  });
});

describe("buscar_pedidos with orden «despacho»", () => {
  const emptyQueue = { entries: [], page: 1, total: 0, summary: { overdue: 0, overdueReady: 0, today: 0, todayReady: 0 }, undatedPending: 5 };

  test("asks for the pending orders up to the Lima day of the clock and keeps the queue's lines", async () => {
    const queue = {
      entries: [{ group: "overdue" as const, order: order(1048, { scheduledDispatchDate: "2026-10-28", payments: [{ status: "confirmed" as const, amount: pen(80), method: "digital_wallet" as const, data: { confirmedAt: new Date(), evidence: { kind: "manual" as const } } }] }), readiness: { kind: "ready" as const, operation: "ship" as const } }],
      page: 2, total: 21, summary: { overdue: 1, overdueReady: 1, today: 0, todayReady: 0 }, undatedPending: 1,
    };
    const { call, deps } = setup({ listDispatchQueue: vi.fn(async () => ok(queue)) });
    const answer = await call("buscar_pedidos", { orden: "despacho", courier: "olva", pagina: 2 });
    expect(deps.listDispatchQueue).toHaveBeenCalledWith(expect.objectContaining({ page: 2, courierId: "c-olva", deliveryStatus: "pending", scheduled: { through: "2026-10-30", unscheduled: false } }), "2026-10-30", access);
    expect(deps.listOrders).not.toHaveBeenCalled();
    expect(answer.run).toMatchObject({ data: { output: {
      resumen: "Atrasados: 1, 1 listo. Para hoy: 0, 0 listos.", sin_fecha_de_despacho: "Además hay 1 pedido pendiente sin fecha de despacho.",
      pedidos: [{ grupo: "Atrasados", numero: "#1048", despacho_programado: "28/10/2026", preparacion: { listo: true, texto: "Listo para enviar" } }],
    } } });
  });

  test("tells an empty queue from an empty filtered queue, with the undated line", async () => {
    const { call } = setup({ listDispatchQueue: vi.fn(async () => ok(emptyQueue)) });
    expect((await call("buscar_pedidos", { orden: "despacho" })).run).toMatchObject({ data: { empty: true, output: { mensaje: "No tienes pedidos para despachar hoy.", sin_fecha_de_despacho: "Además hay 5 pedidos pendientes sin fecha de despacho." } } });
    expect((await call("buscar_pedidos", { orden: "despacho", courier: "olva" })).run).toMatchObject({ data: { output: { mensaje: "No hay pedidos para despachar hoy con esos filtros." } } });
  });

  test("refuses filters that a pending dispatch cannot have", async () => {
    const { call, deps } = setup();
    for (const [filter, conflict] of [
      [{ entrega: "enviada" }, "entrega «enviada»"], [{ incluir_cancelados: true }, "incluir_cancelados"], [{ sin_fecha_de_despacho: true }, "sin_fecha_de_despacho"],
      [{ despachado_desde: "2026-10-01" }, "despachado_desde ni despachado_hasta"], [{ despacho_programado_hasta: "2026-10-31" }, "un despacho programado posterior a hoy"],
    ] as const) {
      expect((await call("buscar_pedidos", { orden: "despacho", ...filter })).run).toEqual({ success: false, error: { code: "INVALID_INPUT",
        message: `orden «despacho» solo lista pedidos con entrega pendiente y despacho programado hasta hoy: no se combina con ${conflict}.` } });
    }
    expect(deps.listDispatchQueue).not.toHaveBeenCalled();
  });
});
