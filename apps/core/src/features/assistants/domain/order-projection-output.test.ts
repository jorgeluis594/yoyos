import { describe, expect, test } from "vitest";
import {
  maskDigitRuns, maskPhone, normalizeText, shortItemNames, toAssistantDispatchEntry, toAssistantOrder, toAssistantOrderSummary,
  type ProjectableDelivery, type ProjectableOrder, type ProjectableReadiness, type ProjectionContext,
} from "@core/src/features/assistants/domain/order-projection";

const iso = (date: Date) => date.toISOString().slice(0, 16);
const context: ProjectionContext = {
  display: { money: (money) => `${money.currency} ${money.amount}`, date: (date) => `D:${iso(date).slice(0, 10)}`, dateTime: (date) => `T:${iso(date)}`, day: (day) => `day:${day}` },
  link: (id) => `link:${id}`,
  readinessText: (readiness, shortItems, owed) => JSON.stringify([readiness.kind, shortItems, owed]),
};
const pen = (amount: number) => ({ amount, currency: "PEN" });
const at = (hour: number) => new Date(`2026-10-30T${String(hour).padStart(2, "0")}:00:00Z`);
const place = { district: "Cercado", province: "Lima", department: "Lima" };
const agency: ProjectableDelivery = { method: "agency", recipient: { name: "Luis", phone: "999111222" }, destination: place, courier: { name: "Shalom" },
  agency: { name: "Agencia Centro", address: "Jr. Unión 450", location: place } };
const store: ProjectableDelivery = { method: "store", recipient: { name: "Luis", phone: "999111222" }, pickupPoint: { name: "Tienda Rosa", address: "Av. Arequipa 10" } };
const home: ProjectableDelivery = { method: "home", recipient: { name: "Luis", phone: "12" }, destination: place };

function order(overrides: Partial<ProjectableOrder> = {}): ProjectableOrder {
  return {
    number: 1001, id: "o1", createdAt: at(15), scheduledDispatchDate: "2026-10-30", shippedAt: null, deliveredAt: null, completedAt: null, cancelled: false, fromCatalog: false,
    chatId: null, buyer: { name: "Carla Pérez", phone: "+51987654789" },
    items: [{ variantId: "v1", productName: "Camisa", variantAttributes: { Talla: "M" }, quantity: 2, unitPrice: pen(40), subtotal: pen(80) }],
    payments: [], delivery: home, deliveryStatus: "pending", itemsTotal: pen(80), deliveryCharge: pen(0), total: pen(80), ...overrides,
  };
}

describe("the full order an assistant reads", () => {
  test("projects every field of a partly paid agency order that was shipped and delivered, with stock being deducted", () => {
    const projected = toAssistantOrder(order({
      chatId: "chat-1", shippedAt: at(16), deliveredAt: at(17), deliveryStatus: "shipped", delivery: agency, itemsTotal: pen(160), deliveryCharge: pen(10), total: pen(170),
      items: [
        { variantId: "v1", productName: "Camisa", variantAttributes: { Talla: "M", Color: "  " }, quantity: 2, unitPrice: pen(40), subtotal: pen(80),
          mentionedPrice: { amount: pen(70), units: 2 } },
        { variantId: "v2", productName: "Pantalón", variantAttributes: {}, quantity: 2, unitPrice: pen(40), subtotal: pen(80), mentionedPrice: { amount: pen(80), units: 2 } },
      ],
      payments: [
        { status: "confirmed", amount: pen(100), method: "digital_wallet", data: { confirmedAt: at(10), evidence: { kind: "manual" } } },
        { status: "confirmed", amount: pen(50), method: "bank_transfer", data: { confirmedAt: at(11), evidence: { kind: "buyer_report" } } },
        { status: "reported", data: { reportedAt: at(12) } },
        { status: "rejected", data: { rejectedAt: at(13), reason: "Monto 987654321 incorrecto" } },
        { status: "voided", amount: pen(20), method: "digital_wallet", data: { voidedAt: at(14) } },
      ],
    }), { stockDue: { kind: "deducting" } }, { kind: "blocked", operation: "ship", reason: { code: "STOCK_WAITING", variantIds: ["v1", "v1", "v2"] } }, context);
    expect(projected).toEqual({
      numero: "#1001", creado: "D:2026-10-30", cliente: "Carla Pérez", origen: "WhatsApp", total: "PEN 170", recibido: "PEN 150", estado_pago: "Pago pendiente",
      por_cobrar: "PEN 20", pago_por_revisar: true, estado_entrega: "Enviada", modalidad: "Agencia", courier: "Shalom", despacho_programado: "day:2026-10-30", enlace: "link:o1",
      despachado: "T:2026-10-30T16:00", entregado: "T:2026-10-30T17:00",
      productos: [
        { producto: "Camisa", combinacion: "M", cantidad: 2, precio_unitario: "PEN 40", subtotal: "PEN 80", precio_mencionado: "PEN 70 por 2" },
        { producto: "Pantalón", cantidad: 2, precio_unitario: "PEN 40", subtotal: "PEN 80" },
      ],
      total_productos: "PEN 160", entrega_cobrada: "PEN 10",
      pagos: [
        { estado: "Confirmado", fecha: "T:2026-10-30T10:00", monto: "PEN 100", metodo: "Billetera digital" },
        { estado: "Confirmado", fecha: "T:2026-10-30T11:00", monto: "PEN 50", metodo: "Transferencia bancaria", con_comprobante: true },
        { estado: "Por revisar", fecha: "T:2026-10-30T12:00", con_comprobante: true },
        { estado: "Rechazado", fecha: "T:2026-10-30T13:00", con_comprobante: true, motivo: "Monto •••321 incorrecto" },
        { estado: "Anulado", fecha: "T:2026-10-30T14:00", monto: "PEN 20", metodo: "Billetera digital" },
      ],
      entrega: { modalidad: "Agencia", destino: "Shalom · Agencia Centro, Jr. Unión 450, Cercado, Lima, Lima", destinatario: "Luis", telefono: "termina en 222", courier: "Shalom" },
      stock: "Descontando stock",
      preparacion: { listo: false, texto: JSON.stringify(["blocked", ["Camisa (M)", "Pantalón"], "PEN 20"]) },
    });
  });

  test("projects a cancelled store order without balance, review flag or readiness", () => {
    const projected = toAssistantOrder(order({
      cancelled: true, delivery: store, deliveryStatus: "delivered", completedAt: at(18), scheduledDispatchDate: null,
      payments: [{ status: "reported", data: { reportedAt: at(12) } }],
    }), { stockDue: { kind: "waiting" } }, { kind: "ready", operation: "ship" }, context);
    expect(projected).toEqual({
      numero: "#1001", creado: "D:2026-10-30", cliente: "Carla Pérez", origen: "Venta manual", total: "PEN 80", recibido: "PEN 0", estado_pago: "Pago pendiente",
      estado: "Cancelado", estado_entrega: "Entregada", modalidad: "Recojo en tienda", enlace: "link:o1", productos: [
        { producto: "Camisa", combinacion: "M", cantidad: 2, precio_unitario: "PEN 40", subtotal: "PEN 80" }],
      total_productos: "PEN 80", pagos: [{ estado: "Por revisar", fecha: "T:2026-10-30T12:00", con_comprobante: true }],
      entrega: { modalidad: "Recojo en tienda", destino: "Recojo en tienda · Tienda Rosa, Av. Arequipa 10", destinatario: "Luis", telefono: "termina en 222", punto_de_recojo: "Tienda Rosa" },
      stock: "Esperando stock",
    });
  });

  test("shows an overpaid completed catalog order with its surplus and an exactly settled one without it", () => {
    const base = order({ fromCatalog: true, chatId: "chat-1", completedAt: at(18), payments: [
      { status: "confirmed", amount: pen(100), method: "bank_transfer", data: { confirmedAt: at(10), evidence: { kind: "manual" } } }] });
    const over = toAssistantOrder(base, { stockDue: { kind: "partial_waiting" } }, { kind: "ready", operation: "deliver" }, context);
    expect(over).toMatchObject({ origen: "Desde el catálogo", estado: "Completado", estado_pago: "Pagado", sobrepago: "PEN 20", recibido: "PEN 100", stock: "Esperando stock",
      preparacion: { listo: true, texto: JSON.stringify(["ready", [], null]) } });
    expect(over).not.toHaveProperty("por_cobrar");
    expect(over).not.toHaveProperty("entrega_cobrada");
    const exact = toAssistantOrder({ ...base, total: pen(100), itemsTotal: pen(100) }, { stockDue: null }, { kind: "delivery_unassigned" }, context);
    expect(exact).not.toHaveProperty("sobrepago");
    expect(exact).not.toHaveProperty("stock");
    expect(exact.preparacion).toEqual({ listo: false, texto: JSON.stringify(["delivery_unassigned", [], null]) });
  });

  test("projects an order without delivery as por definir and a home order without courier or pickup point", () => {
    const projected = toAssistantOrder(order({ delivery: null }), { stockDue: null }, null, context);
    expect(projected.modalidad).toBe("Por definir");
    expect(projected.entrega).toEqual({ modalidad: "Por definir", destino: "Entrega por definir" });
    expect(projected).not.toHaveProperty("courier");
    expect(projected).not.toHaveProperty("preparacion");
    const homeOrder = toAssistantOrder(order(), { stockDue: null }, null, context);
    expect(homeOrder.entrega).toEqual({ modalidad: "A domicilio", destino: "Cercado, Lima, Lima", destinatario: "Luis" });
    expect(homeOrder.modalidad).toBe("A domicilio");
    expect(homeOrder).not.toHaveProperty("courier");
  });

  test("keeps names and combinations that are exactly at their limit and shortens longer ones", () => {
    const item = (productName: string, value: string) => ({ variantId: "v", productName, variantAttributes: { Talla: value }, quantity: 1, unitPrice: pen(1), subtotal: pen(1) });
    const [exact, longer] = toAssistantOrder(order({ items: [item("n".repeat(100), "c".repeat(50)), item("n".repeat(101), "c".repeat(51))] }), { stockDue: null }, null, context).productos;
    expect(exact).toMatchObject({ producto: "n".repeat(100), combinacion: "c".repeat(50) });
    expect(longer).toMatchObject({ producto: `${"n".repeat(99)}…`, combinacion: `${"c".repeat(49)}…` });
  });

  test("names each short item once and ignores unknown variants", () => {
    const value = order({ items: [
      { variantId: "a", productName: "Camisa", variantAttributes: { Talla: "M" }, quantity: 1, unitPrice: pen(1), subtotal: pen(1) },
      { variantId: "b", productName: "Camisa", variantAttributes: { Talla: "M" }, quantity: 1, unitPrice: pen(1), subtotal: pen(1) }] });
    expect(shortItemNames(value, ["missing", "a", "b"])).toEqual(["Camisa (M)"]);
    expect(shortItemNames(value, ["missing"])).toEqual([]);
  });
});

describe("the summary and dispatch entry", () => {
  test("marks a completed order and a buyer-less order in the summary", () => {
    expect(toAssistantOrderSummary(order({ completedAt: at(18), buyer: null, scheduledDispatchDate: null, delivery: store }), context)).toEqual({
      numero: "#1001", creado: "D:2026-10-30", cliente: "Público general", origen: "Venta manual", total: "PEN 80", recibido: "PEN 0", estado_pago: "Pago pendiente", por_cobrar: "PEN 80",
      estado: "Completado", estado_entrega: "Pendiente", modalidad: "Recojo en tienda", enlace: "link:o1" });
  });

  const readiness: ProjectableReadiness = { kind: "blocked", operation: "ship", reason: { code: "PAYMENT_REQUIRED", pendingReport: true } };
  const blocked = { listo: false, texto: JSON.stringify(["blocked", [], "PEN 80"]) };

  test("lists an overdue agency order with its courier, balance and pending payment review", () => {
    expect(toAssistantDispatchEntry(order({ delivery: agency, payments: [{ status: "reported", data: { reportedAt: at(12) } }] }), "overdue", readiness, context)).toEqual({
      grupo: "Atrasados", numero: "#1001", cliente: "Carla Pérez", modalidad: "Agencia", courier: "Shalom", destino: "Shalom · Agencia Centro, Jr. Unión 450, Cercado, Lima, Lima",
      despacho_programado: "day:2026-10-30", estado_pago: "Pago pendiente", por_cobrar: "PEN 80", pago_por_revisar: true, preparacion: blocked, enlace: "link:o1" });
  });

  test("lists a paid pickup order for today with its pickup point and an empty schedule when none is set", () => {
    const paid = order({ delivery: store, scheduledDispatchDate: null, payments: [
      { status: "confirmed", amount: pen(80), method: "digital_wallet", data: { confirmedAt: at(10), evidence: { kind: "manual" } } }] });
    const entry = toAssistantDispatchEntry(paid, "today", { kind: "ready", operation: "ship" }, context);
    expect(entry).toEqual({ grupo: "Para hoy", numero: "#1001", cliente: "Carla Pérez", modalidad: "Recojo en tienda", punto_de_recojo: "Tienda Rosa",
      destino: "Recojo en tienda · Tienda Rosa, Av. Arequipa 10", despacho_programado: "", estado_pago: "Pagado", preparacion: { listo: true, texto: JSON.stringify(["ready", [], null]) }, enlace: "link:o1" });
    expect(toAssistantDispatchEntry(order(), "today", readiness, context)).not.toHaveProperty("courier");
  });
});

describe("masking edge cases", () => {
  test("a phone of exactly three digits is shown, fewer is hidden", () => {
    expect(maskPhone("123")).toBe("termina en 123");
    expect(maskPhone("12")).toBeNull();
    expect(maskPhone("987654789x")).toBe("termina en 789");
  });

  test("masks digit runs that end with a closing bracket and leaves short runs", () => {
    expect(maskDigitRuns("llama (987654789)")).toBe("llama •••789");
    expect(maskDigitRuns("pide 12345 ya")).toBe("pide 12345 ya");
    expect(maskDigitRuns("pide 123456 ya")).toBe("pide •••456 ya");
  });

  test("normalizes spaces and strips every combining mark that follows a digit", () => {
    expect(normalizeText("a   b  c")).toBe("a b c");
    expect(normalizeText("1́̂ José")).toBe("1 José");
  });
});
