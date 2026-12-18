import { describe, expect, test } from "vitest";
import { factproBodyOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-payload";
import type { EstablishmentCode, ReceiptBuyer, ReceiptDocument, ReceiptNumber, Series, TaxId } from "@core/src/features/invoicing/domain/receipt";
import { buildReceiptLines } from "@core/src/features/invoicing/domain/receipt-lines";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = { items: [{ productName: "Polo", variantAttributes: { Talla: "M" }, sku: "P-M", quantity: 3, unitPrice: money(29.9), subtotal: money(89.7) }], deliveryCharge: money(10), extraFeeCharge: money(0), total: money(99.7) } as unknown as OrderForReceipt;
const built = buildReceiptLines(order, peruRules);
if (!built.success) throw new Error("fixture");
const documentFor = (buyer: ReceiptBuyer, extra: Partial<ReceiptDocument> = {}): ReceiptDocument => ({
  receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, issuedOn: "2026-11-30",
  issuer: { taxId: "20601234567" as TaxId, legalName: "Kira Store", tradeName: null, address: "Av. Larco 123", establishmentCode: "0000" as EstablishmentCode },
  buyer, lines: built.data.lines, totals: built.data.totals, currency: "PEN", payment: "cash", ...extra });

describe("factproBodyOf", () => {
  test("maps a boleta to Clientes Varios with client document type 1", () => {
    expect(factproBodyOf(documentFor({ kind: "anonymous" })).cliente).toEqual({ cliente_tipo_documento: "1", cliente_numero_documento: "00000000", cliente_denominacion: "Clientes Varios", cliente_direccion: "-", cliente_email: "", cliente_telefono: "" });
  });
  test("sends neither tipo_documento nor codigo_pais, and no issuer or totals", () => {
    const body = factproBodyOf(documentFor({ kind: "anonymous" })) as Record<string, unknown>;
    const json = JSON.stringify(body);
    for (const key of ["codigo_pais", "emisor", "totales", "total_gravada", "total_igv", "20601234567", "Kira Store"]) expect(json).not.toContain(key);
    expect(json).not.toContain('"tipo_documento"');
    expect(Object.keys(body).sort()).toEqual(["cliente", "condicion_de_pago", "enviar_automaticamente_al_cliente", "fecha_de_emision", "formato_pdf", "items", "moneda", "numero", "serie", "tipo_operacion"]);
    expect(body).toMatchObject({ serie: "B001", numero: 124, tipo_operacion: "1", moneda: "PEN", enviar_automaticamente_al_cliente: false, formato_pdf: "a4" });
  });
  test("maps a DNI to 2, a foreign id to 3, a passport to 5 and a RUC to 4", () => {
    const person = (type: "national_id" | "foreign_id" | "passport") => factproBodyOf(documentFor({ kind: "person", document: { type, number: "45678912" }, name: "Rosa" })).cliente.cliente_tipo_documento;
    expect([person("national_id"), person("foreign_id"), person("passport")]).toEqual(["2", "3", "5"]);
    const factura = factproBodyOf(documentFor({ kind: "business", taxId: "20601234567" as TaxId, legalName: "Bodega", address: null }, { receiptKind: "business", series: "F001" as Series }));
    expect(factura.cliente).toMatchObject({ cliente_tipo_documento: "4", cliente_numero_documento: "20601234567", cliente_direccion: "-" });
    expect(factproBodyOf(documentFor({ kind: "business", taxId: "20601234567" as TaxId, legalName: "Bodega", address: "Av. Lima 1" })).cliente.cliente_direccion).toBe("Av. Lima 1");
  });
  test("sends each line's price with IGV included, incluye_tax true and tipo_tax 1, and no totals", () => {
    expect(factproBodyOf(documentFor({ kind: "anonymous" })).items).toEqual([
      { unidad: "NIU", codigo: "P-M", descripcion: "Polo · M", cantidad: 3, precio: 29.9, incluye_tax: true, tipo_tax: "1", descuento: 0 },
      { unidad: "ZZ", codigo: "", descripcion: "Entrega", cantidad: 1, precio: 10, incluye_tax: true, tipo_tax: "1", descuento: 0 }]);
  });
  test("the cash payment condition carries the order total", () => {
    expect(factproBodyOf(documentFor({ kind: "anonymous" })).condicion_de_pago).toEqual([{ tipo_de_condicion: "0", forma_de_pago: "0", monto: 99.7 }]);
  });
  test("dates the document with the issue date it carries", () => {
    expect(factproBodyOf(documentFor({ kind: "anonymous" }, { issuedOn: "2026-11-30" })).fecha_de_emision).toBe("2026-11-30");
  });
});
