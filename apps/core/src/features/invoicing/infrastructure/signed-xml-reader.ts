import { XMLParser } from "fast-xml-parser";
import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import type { SignedXmlFacts, XmlInvalid } from "@core/src/features/invoicing/domain/signed-xml";

export type SignedXmlRead = SignedXmlFacts & Readonly<{ issuerTaxId: string; amounts: Readonly<{ taxable: Money; igv: Money; payable: Money }> }>;

const parser = new XMLParser({ ignoreAttributes: true, parseTagValue: false, trimValues: true, processEntities: false });
const invalid = (message: string): Result<never, XmlInvalid> => err({ code: "XML_INVALID", message });

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node => typeof value === "object" && value !== null && !Array.isArray(value);
const all = (value: unknown): unknown[] => value === undefined ? [] : Array.isArray(value) ? value : [value];
const textOf = (value: unknown): string | null => typeof value === "string" ? value : isNode(value) && typeof value["#text"] === "string" ? value["#text"] : null;
const child = (node: unknown, name: string): unknown => isNode(node) ? node[name] : undefined;
const pen = (value: unknown): Money | null => {
  const text = textOf(value);
  if (text === null || !/^-?\d+(\.\d+)?$/.test(text)) return null;
  return { amount: Math.round(Number(text) * 100) / 100, currency: "PEN" };
};

/** The IGV tax total (scheme 1000) among the document-level `cac:TaxTotal`s; a document with a single one uses it. */
function igvTaxTotal(invoice: Node): unknown {
  const totals = all(invoice["cac:TaxTotal"]);
  const igv = totals.find((total) => all(child(total, "cac:TaxSubtotal")).some((subtotal) => textOf(child(child(child(subtotal, "cac:TaxCategory"), "cac:TaxScheme"), "cbc:ID")) === "1000"));
  return igv ?? totals[0];
}

/**
 * Reads the document-level UBL elements: the id, the issuer, the IGV taxable and tax amounts and the payable amount.
 * Line-level `cac:InvoiceLine` amounts are never read. The body is never executed or resolved: entities are left as text.
 */
export function readSignedXml(bytes: Uint8Array): Result<SignedXmlRead, XmlInvalid> {
  const xml = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  let parsed: unknown;
  try { parsed = parser.parse(xml); } catch { return invalid("The body is not XML"); }
  const invoice = isNode(parsed) ? parsed["Invoice"] ?? parsed["CreditNote"] ?? parsed["DebitNote"] : undefined;
  if (!isNode(invoice)) return invalid("The body is not a UBL document");
  const documentId = textOf(invoice["cbc:ID"]);
  const issuer = textOf(child(child(child(child(invoice["cac:AccountingSupplierParty"], "cac:Party"), "cac:PartyIdentification"), "cbc:ID"), "#text"))
    ?? textOf(child(child(child(invoice["cac:AccountingSupplierParty"], "cac:Party"), "cac:PartyIdentification"), "cbc:ID"));
  const taxTotal = igvTaxTotal(invoice);
  const subtotal = all(child(taxTotal, "cac:TaxSubtotal"))[0];
  const igv = pen(child(taxTotal, "cbc:TaxAmount"));
  const taxable = pen(child(subtotal, "cbc:TaxableAmount"));
  const payable = pen(child(invoice["cac:LegalMonetaryTotal"], "cbc:PayableAmount"));
  if (documentId === null || issuer === null || !igv || !taxable || !payable) return invalid("The XML lacks its identity or amounts");
  return ok({ xml, byteSize: bytes.byteLength, documentId, issuerTaxId: issuer, amounts: { taxable, igv, payable } });
}
