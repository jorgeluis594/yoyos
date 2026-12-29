import { salesTimeZone } from "@shared/orders-date";
import type { Currency, Money } from "@shared/money";
import { netUnitPriceOf, type TaxBuyer, type TaxSnapshot, type SaleDocumentLine } from "@core/src/features/invoicing/domain/sale-document";

/**
 * The body of `POST {base}/documentos` of Factpro API v2: lorito-killer's production body field for field (Yoyos shares its Factpro credential, founder decision of
 * 2026-12-02), except the gravado IGV fields, which follow the archived «Factura al contado» and «Boleta Gravada» examples (docs.factpro.la, Wayback Machine, Dec 2024).
 * Every amount comes from the domain's cents split: the adapter never recomputes the IGV, and the totals are the sum of the lines.
 */
export type FactproV2DocumentBody = Readonly<{
  tipo_documento: "01" | "03"; serie: string; numero: string; tipo_operacion: "0101"; fecha_de_emision: string; hora_de_emision: string; moneda: Currency;
  fecha_de_vencimiento: ""; enviar_automaticamente_al_cliente: false;
  datos_del_emisor: Readonly<{ codigo_establecimiento: string }>;
  cliente: Readonly<{ cliente_tipo_documento: string; cliente_numero_documento: string; cliente_denominacion: string; codigo_pais: "PE"; ubigeo: ""; cliente_direccion: string; cliente_email: ""; cliente_telefono: "" }>;
  totales: Readonly<{ total_exportacion: 0; total_gravadas: number; total_inafectas: 0; total_exoneradas: 0; total_gratuitas: 0; total_tax: number; total_venta: number }>;
  items: readonly FactproV2Item[];
  acciones: Readonly<{ formato_pdf: "a4" }>;
  termino_de_pago: Readonly<{ descripcion: "Contado"; tipo: "0" }>;
  metodo_de_pago: "Efectivo"; canal_de_venta: ""; orden_de_compra: ""; almacen: ""; observaciones: "";
}>;
type FactproV2Item = Readonly<{
  unidad: "NIU" | "ZZ"; codigo: string; descripcion: string; codigo_producto_sunat: ""; codigo_producto_gsl: ""; cantidad: number;
  valor_unitario: number; precio_unitario: number; tipo_tax: "10"; total_base_tax: number; porcentaje_tax: 18; total_tax: number; total: number;
}>;
type FactproV2Client = FactproV2DocumentBody["cliente"];

const client = (type: string, number: string, name: string, address: string): FactproV2Client =>
  ({ cliente_tipo_documento: type, cliente_numero_documento: number, cliente_denominacion: name, codigo_pais: "PE", ubigeo: "", cliente_direccion: address, cliente_email: "", cliente_telefono: "" });

/** SUNAT's catalog 06 codes, which v2 takes as they are (v3 has its own column): 1 DNI, 4 carné de extranjería, 7 passport, 6 RUC. */
const personTypeCodes = { national_id: "1", foreign_id: "4", passport: "7" } as const;

/** The anonymous boleta is lorito-killer's («Clientes Varios», type 1, 11111111), the one v2 accepts in production. */
function clientOf(buyer: TaxBuyer): FactproV2Client {
  switch (buyer.kind) {
    case "anonymous": return client("1", "11111111", "Clientes Varios", "-");
    case "person": return client(personTypeCodes[buyer.document.type], buyer.document.number, buyer.name, "-");
    case "business": return client("6", buyer.taxId, buyer.legalName, buyer.address ?? "-");
  }
}

const amount = (money: Money): number => money.amount;

/** `valor_unitario` is the unit value without IGV: the line's base over its quantity, to the 10 decimals SUNAT allows (assumption: Factpro accepts them). */
const unitValueOf = (line: SaleDocumentLine): number => Number((line.base.amount / line.quantity).toFixed(10));

/** Discounts reach the provider as net prices: what was charged per unit, and no discount field. */
const itemOf = (line: SaleDocumentLine): FactproV2Item => ({
  unidad: line.unit === "product" ? "NIU" : "ZZ", codigo: line.code ?? "", descripcion: line.description, codigo_producto_sunat: "", codigo_producto_gsl: "", cantidad: line.quantity,
  valor_unitario: unitValueOf(line), precio_unitario: netUnitPriceOf(line), tipo_tax: "10", total_base_tax: amount(line.base), porcentaje_tax: 18, total_tax: amount(line.tax), total: amount(line.total),
});

/** `HH:mm:ss` in `salesTimeZone`: the document carries only the date, and v2 asks for the time as lorito-killer sends it. */
export function salesTimeOf(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: salesTimeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "00";
  return `${part("hour")}:${part("minute")}:${part("second")}`;
}

export function factproV2BodyOf(document: TaxSnapshot, now: Date): FactproV2DocumentBody {
  return {
    tipo_documento: document.kind === "business" ? "01" : "03", serie: document.series, numero: String(document.number), tipo_operacion: "0101",
    fecha_de_emision: document.issuedOn, hora_de_emision: salesTimeOf(now), moneda: document.currency, fecha_de_vencimiento: "", enviar_automaticamente_al_cliente: false,
    datos_del_emisor: { codigo_establecimiento: document.issuer.establishmentCode },
    cliente: clientOf(document.buyer),
    totales: { total_exportacion: 0, total_gravadas: amount(document.totals.taxable), total_inafectas: 0, total_exoneradas: 0, total_gratuitas: 0,
      total_tax: amount(document.totals.tax), total_venta: amount(document.totals.total) },
    items: document.lines.map(itemOf),
    acciones: { formato_pdf: "a4" }, termino_de_pago: { descripcion: "Contado", tipo: "0" },
    metodo_de_pago: "Efectivo", canal_de_venta: "", orden_de_compra: "", almacen: "", observaciones: "",
  };
}
