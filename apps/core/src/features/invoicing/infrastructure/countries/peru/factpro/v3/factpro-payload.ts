import type { Currency, Money } from "@shared/money";
import { netUnitPriceOf, type TaxBuyer, type TaxSnapshot, type SaleDocumentLine } from "@core/src/features/invoicing/domain/sale-document";

/** The body of `POST /api/v3/documentos`. No issuer, no totals, no `tipo_documento`, no `codigo_pais` (A11): Factpro takes the type from the series. */
export type FactproDocumentBody = Readonly<{
  serie: string; numero: number; tipo_operacion: "1"; fecha_de_emision: string; moneda: Currency;
  enviar_automaticamente_al_cliente: false; formato_pdf: "a4";
  cliente: Readonly<{ cliente_tipo_documento: string; cliente_numero_documento: string; cliente_denominacion: string; cliente_direccion: string; cliente_email: ""; cliente_telefono: "" }>;
  items: readonly FactproItem[];
  condicion_de_pago: readonly Readonly<{ tipo_de_condicion: "0"; forma_de_pago: "0"; monto: number }>[];
}>;
type FactproItem = Readonly<{ unidad: "NIU" | "ZZ"; codigo: string; descripcion: string; cantidad: number; precio: number; incluye_tax: true; tipo_tax: "1"; descuento: 0 }>;
type FactproClient = FactproDocumentBody["cliente"];

const client = (type: string, number: string, name: string, address: string): FactproClient =>
  ({ cliente_tipo_documento: type, cliente_numero_documento: number, cliente_denominacion: name, cliente_direccion: address, cliente_email: "", cliente_telefono: "" });

const personTypeCodes = { national_id: "2", foreign_id: "3", passport: "5" } as const;

/** Factpro document types: 1 no document (A10), 2 DNI, 3 CE, 4 RUC, 5 passport. */
function clientOf(buyer: TaxBuyer): FactproClient {
  switch (buyer.kind) {
    case "anonymous": return client("1", "00000000", "Clientes Varios", "-");
    case "person": return client(personTypeCodes[buyer.document.type], buyer.document.number, buyer.name, "-");
    case "business": return client("4", buyer.taxId, buyer.legalName, buyer.address ?? "-");
  }
}

const itemOf = (line: SaleDocumentLine): FactproItem =>
  ({ unidad: line.unit === "product" ? "NIU" : "ZZ", codigo: line.code ?? "", descripcion: line.description, cantidad: line.quantity, precio: netUnitPriceOf(line), incluye_tax: true, tipo_tax: "1", descuento: 0 });

const amount = (money: Money): number => money.amount;

export function factproBodyOf(document: TaxSnapshot): FactproDocumentBody {
  return {
    serie: document.series, numero: document.number, tipo_operacion: "1", fecha_de_emision: document.issuedOn, moneda: document.currency,
    enviar_automaticamente_al_cliente: false, formato_pdf: "a4",
    cliente: clientOf(document.buyer), items: document.lines.map(itemOf),
    condicion_de_pago: [{ tipo_de_condicion: "0", forma_de_pago: "0", monto: amount(document.totals.total) }],
  };
}
