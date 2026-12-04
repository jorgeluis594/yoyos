import { describe, expect, test } from "vitest";
import { toSalesSummaryOutput, type ProjectableFigures, type ProjectableSalesSummary, type SalesSummaryContext } from "@core/src/features/assistants/domain/sales-projection";
import { previousPeriod } from "@core/src/features/assistants/domain/sales-period";

const display = { money: (money: { amount: number; currency: string }) => `${money.currency} ${money.amount.toFixed(2)}`, date: (d: Date) => d.toISOString(), dateTime: (d: Date) => d.toISOString(), day: (day: string) => day };
const period = { from: "2026-10-10", through: "2026-10-19", cutToToday: false };
const named = "del 2026-09-30 al 2026-10-09";
const dates = "del 2026-10-10 al 2026-10-19";
const context = (storeCurrency = "PEN", today = "2026-11-01"): SalesSummaryContext => ({ display, period, previous: previousPeriod(period), today, storeCurrency });

function fig(currency: string, total: number, over: Partial<ProjectableFigures> = {}): ProjectableFigures {
  const m = (amount: number) => ({ amount, currency });
  return { currency, orders: 1, items: m(total), deliveryCharges: m(0), total: m(total), received: m(total), owed: m(0), overpaid: m(0),
    receivedBy: [{ label: "Yape", amount: m(total) }], cancelled: { orders: 0, total: m(0), confirmed: m(0) }, ...over };
}
const cancelledOnly = (currency: string, orders: number, total: number, confirmed: number): ProjectableFigures =>
  fig(currency, 0, { orders: 0, received: { amount: 0, currency }, receivedBy: [], cancelled: { orders, total: { amount: total, currency }, confirmed: { amount: confirmed, currency } } });
const run = (current: ProjectableFigures[], previous: ProjectableFigures[] = [], ctx = context(), over: Partial<ProjectableSalesSummary> = {}) =>
  toSalesSummaryOutput({ current, previous, pendingReports: { reports: 0, orders: 0 }, storeHasOrders: true, ...over }, ctx);
const refund = (scope: string, amount: string) => `En pedidos cancelados${scope} hay ${amount} en pagos confirmados. Si devolviste ese dinero, anula esos pagos en Yoyos desde la web.`;

describe("a period without sales", () => {
  test("says the store has no orders yet", () => {
    expect(run([], [], context(), { storeHasOrders: false })).toEqual({ output: { mensaje: "Tu tienda todavía no tiene pedidos.", bloques: [] }, empty: true });
  });

  test("names each currency with cancelled orders in store-first order and each currency sold in the previous period", () => {
    const { output, empty } = run(
      [cancelledOnly("USD", 2, 20, 5), cancelledOnly("PEN", 1, 100, 0), cancelledOnly("EUR", 0, 0, 0)],
      [fig("USD", 90, { orders: 3, received: { amount: 60, currency: "USD" } }), fig("PEN", 50)]);
    expect(empty).toBe(true);
    expect(output).toEqual({
      periodo: "Del 2026-10-10 al 2026-10-19", mensaje: `No hay ventas ${dates}.`, bloques: [],
      cancelados: ["1 pedido cancelado en PEN (PEN 100.00) no cuenta en las ventas.", "2 pedidos cancelados en USD (USD 20.00) no cuentan en las ventas.", refund(" en USD", "USD 5.00")],
      periodo_anterior: [
        `En el periodo anterior (${named}) en PEN: ventas PEN 50.00, 1 pedido, ticket promedio PEN 50.00, recibido PEN 50.00.`,
        `En el periodo anterior (${named}) en USD: ventas USD 90.00, 3 pedidos, ticket promedio USD 30.00, recibido USD 60.00.`],
    });
  });

  test("a single currency is not named, and a previous period without sales says so", () => {
    expect(run([cancelledOnly("PEN", 1, 100, 40)], [fig("PEN", 50)]).output).toEqual({
      periodo: "Del 2026-10-10 al 2026-10-19", mensaje: `No hay ventas ${dates}.`, bloques: [],
      cancelados: ["1 pedido cancelado (PEN 100.00) no cuenta en las ventas.", refund("", "PEN 40.00")],
      periodo_anterior: [`En el periodo anterior (${named}): ventas PEN 50.00, 1 pedido, ticket promedio PEN 50.00, recibido PEN 50.00.`] });
    const nothing = run([], []).output;
    expect(nothing.periodo_anterior).toEqual([`Tampoco hubo ventas en el periodo anterior (${dates.replace("2026-10-10", "2026-09-30").replace("2026-10-19", "2026-10-09")}).`]);
    expect(nothing).not.toHaveProperty("cancelados");
  });
});

describe("blocks per currency", () => {
  const sold = ["EUR", "PEN", "USD"].map((currency) => fig(currency, 10));

  test("the store currency comes first and the others follow by code", () => {
    expect(run([sold[2], sold[0], sold[1]]).output.bloques.map((block) => block.moneda)).toEqual(["PEN", "EUR", "USD"]);
    expect(run([sold[1], sold[0], sold[2]], [], context("USD")).output.bloques.map((block) => block.moneda)).toEqual(["USD", "EUR", "PEN"]);
    expect(run(sold, [], context("PEN")).output.bloques[0].comparacion).toEqual({ encabezado: "Sin ventas en el periodo anterior (del 2026-09-30 al 2026-10-09).", lineas: [] });
  });

  test("a currency sold only before shows its previous figures, and its cancelled orders only when it has some", () => {
    const withCancelled = run([fig("PEN", 10), cancelledOnly("EUR", 1, 5, 0)], [fig("EUR", 40, { orders: 2 })]).output.bloques;
    expect(withCancelled.map((block) => block.moneda)).toEqual(["PEN", "EUR"]);
    expect(withCancelled[1]).toEqual({ moneda: "EUR", mensaje: `No hay ventas en EUR ${dates}.`, cancelados: ["1 pedido cancelado (EUR 5.00) no cuenta en las ventas."],
      comparacion: { encabezado: `En el periodo anterior (${named}): ventas EUR 40.00, 2 pedidos, ticket promedio EUR 20.00, recibido EUR 40.00.`, lineas: [] } });
    const without = run([fig("PEN", 10)], [fig("EUR", 40, { orders: 2 })]).output.bloques[1];
    expect(without).not.toHaveProperty("cancelados");
    expect(without.mensaje).toBe(`No hay ventas en EUR ${dates}.`);
  });

  test("received money is listed by method, largest first, only when something was received", () => {
    const m = (amount: number) => ({ amount, currency: "PEN" });
    const block = (over: Partial<ProjectableFigures>) => run([fig("PEN", 10, over)]).output.bloques[0];
    const noPayments = "Todavía no hay pagos confirmados de estas ventas.";
    expect(block({ received: m(0), receivedBy: [{ label: "Yape", amount: m(0) }] })).toMatchObject({ sin_pagos: noPayments });
    expect(block({ received: m(0), receivedBy: [{ label: "Yape", amount: m(0) }] })).not.toHaveProperty("por_medio_de_pago");
    expect(block({ received: m(10), receivedBy: [] })).toMatchObject({ sin_pagos: noPayments });
    expect(block({ received: m(100), receivedBy: [{ label: "Yape", amount: m(60) }, { label: "Plin", amount: m(30) }, { label: "Yape", amount: m(10) }] }).por_medio_de_pago)
      .toEqual(["Yape: PEN 70.00 (70%)", "Plin: PEN 30.00 (30%)"]);
    expect(block({ received: m(10), receivedBy: [{ label: "Yape", amount: m(0.04) }, { label: "Plin", amount: m(9.96) }] }).por_medio_de_pago)
      .toEqual(["Plin: PEN 9.96 (100%)", "Yape: PEN 0.04 (menos de 1%)"]);
    expect(block({ received: m(10), receivedBy: [{ label: "Zeta", amount: m(5) }, { label: "Álamo", amount: m(5) }] }).por_medio_de_pago).toEqual(["Álamo: PEN 5.00 (50%)", "Zeta: PEN 5.00 (50%)"]);
  });

  test("shows owed, overpaid and cancelled lines only when they exist, and marks an open period", () => {
    const plain = run([fig("PEN", 10)], [], context("PEN", "2026-10-19")).output.bloques[0];
    expect(plain).toMatchObject({ por_cobrar_de_estas_ventas: "PEN 0.00", periodo_abierto: "Este periodo sigue abierto: su recibido puede subir mientras se pagan sus ventas." });
    expect(plain).not.toHaveProperty("exceso_recibido");
    expect(plain).not.toHaveProperty("cancelados");
    expect(run([fig("PEN", 10)]).output.bloques[0]).not.toHaveProperty("periodo_abierto");
    const rich = run([fig("PEN", 10, { overpaid: { amount: 2, currency: "PEN" }, cancelled: { orders: 1, total: { amount: 5, currency: "PEN" }, confirmed: { amount: 3, currency: "PEN" } } })]).output.bloques[0];
    expect(rich).toMatchObject({ exceso_recibido: "PEN 2.00", cancelados: ["1 pedido cancelado (PEN 5.00) no cuenta en las ventas.", refund("", "PEN 3.00")] });
  });

  test("a currency without a block still reports confirmed money held by its cancelled orders, in order", () => {
    const { output } = run([fig("PEN", 10), cancelledOnly("USD", 1, 5, 7), cancelledOnly("EUR", 1, 5, 3), cancelledOnly("CHF", 1, 5, 0)]);
    expect(output.bloques.map((block) => block.moneda)).toEqual(["PEN"]);
    expect(output.cancelados).toEqual([refund(" en EUR", "EUR 3.00"), refund(" en USD", "USD 7.00")]);
    expect(run([fig("PEN", 10)]).output).not.toHaveProperty("cancelados");
  });
});

describe("comparison with the previous period", () => {
  const m = (amount: number) => ({ amount, currency: "PEN" });
  const lines = (now: ProjectableFigures, before: ProjectableFigures) => run([now], [before]).output.bloques[0].comparacion;

  test("words an increase with sign and percent, equal figures, and an increase from nothing without percent", () => {
    const comparison = lines(fig("PEN", 150, { orders: 3 }), fig("PEN", 100, { orders: 2, received: m(0), receivedBy: [] }));
    expect(comparison?.encabezado).toBe(`Comparado con el periodo anterior (${named}):`);
    expect(comparison?.lineas).toEqual([
      "Ventas: PEN 150.00 en este periodo y PEN 100.00 en el anterior: PEN 50.00 más que en el anterior (+50%).",
      "Pedidos: 3 en este periodo y 2 en el anterior: 1 más que en el anterior (+50%).",
      "Ticket promedio: PEN 50.00 en este periodo y PEN 50.00 en el anterior: igual que en el anterior.",
      "Recibido: PEN 150.00 en este periodo y PEN 0.00 en el anterior: PEN 150.00 más que en el anterior.",
    ]);
  });

  test("words a decrease with the minus sign and a tiny change as under one percent", () => {
    expect(lines(fig("PEN", 50), fig("PEN", 100))?.lineas[0]).toBe("Ventas: PEN 50.00 en este periodo y PEN 100.00 en el anterior: PEN 50.00 menos que en el anterior (−50%).");
    expect(lines(fig("PEN", 100), fig("PEN", 100.01))?.lineas[0]).toBe("Ventas: PEN 100.00 en este periodo y PEN 100.01 en el anterior: PEN 0.01 menos que en el anterior (menos de 1%).");
  });
});

describe("pending payment reports", () => {
  test("uses the singular or plural wording and is absent without reports", () => {
    const withReports = (reports: number, orders: number) => run([fig("PEN", 10)], [], context(), { pendingReports: { reports, orders } }).output;
    expect(withReports(1, 1).pagos_por_revisar).toBe("1 pago reportado por revisar, en 1 pedido. Se aprueba o rechaza en Yoyos.");
    expect(withReports(3, 2).pagos_por_revisar).toBe("3 pagos reportados por revisar, en 2 pedidos. Se aprueban o rechazan en Yoyos.");
    expect(withReports(0, 0)).not.toHaveProperty("pagos_por_revisar");
  });
});
