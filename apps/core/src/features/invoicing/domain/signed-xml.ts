import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { Result } from "@shared/result";
import { documentIdOf, type DocumentNumber, type Series } from "@core/src/features/invoicing/domain/sale-document";

/** The stored legal document: only `checkSignedXml` makes one, so a stored XML is always the submission's own. */
export type SignedXml = string & { readonly __brand: "SignedXml" };
export type XmlInvalid = Readonly<{ code: "XML_INVALID"; message: string }>;

/** INVOICING_XML_MAX_BYTES: the table's CHECK allows the same 2 MB. */
export const maxSignedXmlBytes = 2_097_152;

const normalize = (value: string) => value.trim().toUpperCase();
const invalid = (message: string): Result<never, XmlInvalid> => err({ code: "XML_INVALID", message });

/** What the reader found in the body: the text, its size in bytes and the document id (`cbc:ID`). */
export type SignedXmlFacts = Readonly<{ xml: string; byteSize: number; documentId: string }>;

/** Proves the body is the XML of the submission that asked for it: non-empty, within the limit and carrying `SERIE-NÚMERO`. */
export function checkSignedXml(facts: SignedXmlFacts, expected: Readonly<{ series: Series; number: DocumentNumber }>): Result<SignedXml, XmlInvalid> {
  if (facts.byteSize < 1 || facts.xml.trim() === "") return invalid("The XML is empty");
  if (facts.byteSize > maxSignedXmlBytes) return invalid("The XML is larger than the limit");
  if (normalize(facts.documentId) !== normalize(documentIdOf(expected.series, expected.number))) return invalid("The XML is another document's");
  return ok(facts.xml as SignedXml);
}

/** What reading a signed document yields: its identity facts, the issuer's tax id and the document-level amounts. */
export type SignedXmlRead = SignedXmlFacts & Readonly<{ issuerTaxId: string; amounts: Readonly<{ taxable: Money; tax: Money; payable: Money }> }>;

/** The XML bytes as text. Bytes that are not UTF-8 are refused, never repaired: the stored copy is the fiscal record. A UTF-8 BOM is dropped. */
export function decodeSignedXml(bytes: Uint8Array): Result<string, XmlInvalid> {
  try { return ok(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { return invalid("The XML is not UTF-8"); }
}
