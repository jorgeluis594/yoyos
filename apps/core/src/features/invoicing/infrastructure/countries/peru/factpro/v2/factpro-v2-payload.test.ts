import { describe, expect, test } from "vitest";
import { factproV2BodyOf, limaTimeOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-payload";
import type { EstablishmentCode, ReceiptBuyer, ReceiptDocument, ReceiptNumber, Series, TaxId } from "@core/src/features/invoicing/domain/receipt";
import { buildReceiptLines } from "@core/src/features/invoicing/domain/receipt-lines";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = { items: [{ productName: "Polo", variantAttributes: { Talla: "M" }, sku: "P-M", quantity: 3, unitPrice: money(29.9), subtotal: money(89.7) }], deliveryCharge: money(10), extraFeeCharge: money(0), total: money(99.7) } as unknown as OrderForReceipt;
const built = buildReceiptLines(order, peruRules);
if (!built.success) throw new Error("fixture");
const now = new Date("2026-12-01T15:04:05Z"); // 10:04:05 in Lima (UTC-5)
const documentFor = (buyer: ReceiptBuyer, extra: Partial<ReceiptDocument> = {}): ReceiptDocument => ({
  receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, issuedOn: "2026-12-01",
  issuer: { taxId: "20601234567" as TaxId, legalName: "Kira Store", tradeName: null, address: "Av. Larco 123", establishmentCode: "0001" as EstablishmentCode },
  buyer, lines: built.data.lines, totals: built.data.totals, currency: "PEN", payment: "cash", ...extra });
const bodyOf = (buyer: ReceiptBuyer = { kind: "anonymous" }, extra: Partial<ReceiptDocument> = {}) => factproV2BodyOf(documentFor(buyer, extra), now);

describe("factproV2BodyOf", () => {
  test("a boleta is type 03 with a string number, operation 0101, the Lima date and time, and the establishment code", () => {
    expect(bodyOf()).toMatchObject({ tipo_documento: "03", serie: "B001", numero: "124", tipo_operacion: "0101", fecha_de_emision: "2026-12-01", hora_de_emision: "10:04:05", moneda: "PEN",
      enviar_automaticamente_al_cliente: false, datos_del_emisor: { codigo_establecimiento: "0001" }, acciones: { formato_pdf: "a4" }, termino_de_pago: { descripcion: "Contado", tipo: "0" }, metodo_de_pago: "Efectivo", canal_de_venta: "", orden_de_compra: "", almacen: "", observaciones: "", fecha_de_vencimiento: "" });
  });
  test("has lorito-killer's top-level keys and nothing else, so the shared Factpro credential sees the same document shape", () => {
    expect(Object.keys(bodyOf()).sort()).toEqual(["acciones", "almacen", "canal_de_venta", "cliente", "datos_del_emisor", "enviar_automaticamente_al_cliente", "fecha_de_emision", "fecha_de_vencimiento", "hora_de_emision", "items", "metodo_de_pago", "moneda", "numero", "observaciones", "orden_de_compra", "serie", "termino_de_pago", "tipo_documento", "tipo_operacion", "totales"]);
    expect(Object.keys(bodyOf().totales).sort()).toEqual(["total_exportacion", "total_gravadas", "total_gratuitas", "total_inafectas", "total_exoneradas", "total_tax", "total_venta"].sort());
  });
  test("a factura is type 01", () => {
    expect(bodyOf({ kind: "business", taxId: "20601234567" as TaxId, legalName: "Bodega", address: null }, { receiptKind: "business", series: "F001" as Series }).tipo_documento).toBe("01");
  });
  test("every line is gravada: tipo_tax 10, 18 %, base and IGV from the cents split, price with IGV, unit value without it", () => {
    expect(bodyOf().items).toEqual([
      { unidad: "NIU", codigo: "P-M", descripcion: "Polo · M", codigo_producto_sunat: "", codigo_producto_gsl: "", cantidad: 3, valor_unitario: 25.34, precio_unitario: 29.9, tipo_tax: "10", total_base_tax: 76.02, porcentaje_tax: 18, total_tax: 13.68, total: 89.7 },
      { unidad: "ZZ", codigo: "", descripcion: "Entrega", codigo_producto_sunat: "", codigo_producto_gsl: "", cantidad: 1, valor_unitario: 8.47, precio_unitario: 10, tipo_tax: "10", total_base_tax: 8.47, porcentaje_tax: 18, total_tax: 1.53, total: 10 }]);
  });
  test("the totals are the document's, equal to the sum of the lines, and everything else is zero", () => {
    const body = bodyOf();
    expect(body.totales).toEqual({ total_exportacion: 0, total_gravadas: 84.49, total_inafectas: 0, total_exoneradas: 0, total_gratuitas: 0, total_tax: 15.21, total_venta: 99.7 });
    const cents = (value: number) => Math.round(value * 100);
    expect(body.items.reduce((sum, item) => sum + cents(item.total_base_tax), 0)).toBe(cents(body.totales.total_gravadas));
    expect(body.items.reduce((sum, item) => sum + cents(item.total_tax), 0)).toBe(cents(body.totales.total_tax));
    expect(body.items.reduce((sum, item) => sum + cents(item.total), 0)).toBe(cents(body.totales.total_venta));
  });
  test("the anonymous buyer is lorito-killer's Clientes Varios with SUNAT type 1", () => {
    expect(bodyOf().cliente).toEqual({ cliente_tipo_documento: "1", cliente_numero_documento: "11111111", cliente_denominacion: "Clientes Varios", codigo_pais: "PE", ubigeo: "", cliente_direccion: "-", cliente_email: "", cliente_telefono: "" });
  });
  test("buyers carry SUNAT codes: DNI 1, carné de extranjería 4, passport 7 and RUC 6", () => {
    const person = (type: "national_id" | "foreign_id" | "passport") => bodyOf({ kind: "person", document: { type, number: "45678912" }, name: "Rosa" }).cliente.cliente_tipo_documento;
    expect([person("national_id"), person("foreign_id"), person("passport")]).toEqual(["1", "4", "7"]);
    expect(bodyOf({ kind: "business", taxId: "20601234567" as TaxId, legalName: "Bodega", address: "Av. Lima 1" }).cliente).toMatchObject({ cliente_tipo_documento: "6", cliente_numero_documento: "20601234567", cliente_denominacion: "Bodega", cliente_direccion: "Av. Lima 1" });
    expect(bodyOf({ kind: "business", taxId: "20601234567" as TaxId, legalName: "Bodega", address: null }).cliente.cliente_direccion).toBe("-");
  });
  test("Lima time is UTC-5 across the UTC midnight", () => {
    expect(limaTimeOf(new Date("2026-12-02T03:30:00Z"))).toBe("22:30:00");
    expect(limaTimeOf(new Date("2026-12-02T05:00:00Z"))).toBe("00:00:00");
  });
});
