import { expect, test } from "vitest";
import { inStoreSaleTextsEs, inStoreSaleTextsPt } from "@core/src/features/in-store-sales/presentation/in-store-sale-texts";
import { plainDocument, ticketContent, type TicketWording } from "@core/src/features/in-store-sales/application/ticket-content";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const wording: TicketWording = { texts: inStoreSaleTextsEs.ticket, money: (amount) => `S/ ${amount.toFixed(2)}` };
const order = {
  number: 1042, createdAt: new Date("2026-12-22T02:00:00Z"), total: money(89),
  items: [{ productName: "Polo", variantAttributes: { Talla: "M" }, quantity: 1, unitPrice: money(59), subtotal: money(59) },
    { productName: "Gorra", variantAttributes: {}, quantity: 1, unitPrice: money(30), subtotal: money(30) }],
  payments: [
    { status: "confirmed", amount: money(50), method: "card", paymentMethod: { name: "Tarjeta" } },
    { status: "confirmed", amount: money(39), method: "cash", paymentMethod: { name: "Efectivo" } },
    { status: "voided", amount: money(39), method: "cash", paymentMethod: { name: "Efectivo" } },
  ],
} as unknown as Parameters<typeof plainDocument>[0];

test("the plain ticket says it is not a receipt", () => {
  const document = plainDocument(order, "Kira Store", wording);
  expect(document.header).toMatchObject({ legalName: "Kira Store", title: "Venta #1042" });
  expect(document.meta).toEqual(["Fecha: 21/12/2026"]);
  expect(document.rows.map((row) => [row.description, row.amount])).toEqual([["Polo · M", "59.00"], ["Gorra", "30.00"]]);
  expect(document.totals).toEqual([{ label: "Total", value: "S/ 89.00", strong: true }]);
  expect(document.footer).toBe("Este documento no es un comprobante de pago.");
  expect(document.stamp).toBeNull();
});

test("the ticket never carries the amount received", () => {
  // The sale's screen heard S/ 100.00 and gave S/ 11.00 back; nothing of that is in the order, so only the payments print.
  const content = ticketContent(order, { document: plainDocument(order, "Kira Store", wording), sellerName: "Luis" }, wording);
  expect(content.payments.lines).toEqual([{ label: "Tarjeta", value: "S/ 50.00" }, { label: "Efectivo", value: "S/ 39.00" }]);
  expect(content.attendedBy).toBe("Atendido por Luis");
  expect(JSON.stringify(content)).not.toMatch(/100\.00|11\.00|Recibido|Vuelto/);
});

test("the ticket omits the empty lines of the branch", () => {
  const sale = { document: plainDocument(order, "Kira Store", wording), sellerName: null };
  expect(ticketContent(order, { ...sale, branch: { name: "Miraflores", address: "Av. Larco 345", phone: "987654321" } }, wording).branchLines)
    .toEqual(["Miraflores", "Av. Larco 345", "987654321"]);
  expect(ticketContent(order, { ...sale, branch: { name: "Miraflores", address: null, phone: "" } }, wording).branchLines).toEqual(["Miraflores"]);
  expect(ticketContent(order, { ...sale, branch: null }, wording).branchLines).toEqual([]);
});

test("a ticket reprinted after the seller deleted their account names the deleted account", () => {
  const sale = { document: plainDocument(order, "Kira Store", wording), sellerName: "" };
  expect(ticketContent(order, sale, wording).attendedBy).toBe("Atendido por Cuenta eliminada");
  expect(ticketContent(order, sale, { ...wording, texts: inStoreSaleTextsPt.ticket }).attendedBy).toBe("Atendido por Conta excluída");
  expect(ticketContent(order, { ...sale, sellerName: null }, wording).attendedBy).toBeNull();
});
