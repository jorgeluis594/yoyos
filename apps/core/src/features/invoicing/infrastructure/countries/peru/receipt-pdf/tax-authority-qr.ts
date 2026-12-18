import QRCode from "qrcode";
import type { ReceiptDocument, ReceiptTotals } from "@core/src/features/invoicing/domain/receipt";

/** SUNAT's catalog 06 codes of the buyer's document, as the provider receives them. */
const buyerTypeCode = { national_id: "1", foreign_id: "4", passport: "7" } as const;

function buyerFields(document: ReceiptDocument): readonly [string, string] {
  const { buyer } = document;
  switch (buyer.kind) {
    case "anonymous": return ["1", "11111111"];
    case "person": return [buyerTypeCode[buyer.document.type], buyer.document.number];
    case "business": return ["6", buyer.taxId];
  }
}

/** The text the QR carries: issuer RUC, type, series, number, IGV, total, issue date, buyer's document type and number, and the hash the provider returned. IGV and total are the printed `totals`, which the signed XML may have adjusted, so the QR always agrees with the paper. */
export function taxAuthorityQrContent(document: ReceiptDocument, totals: ReceiptTotals, hash: string): string {
  const [buyerType, buyerNumber] = buyerFields(document);
  const type = document.receiptKind === "business" ? "01" : "03";
  return [document.issuer.taxId, type, document.series, String(document.number), totals.tax.amount.toFixed(2), totals.total.amount.toFixed(2),
    document.issuedOn, buyerType, buyerNumber, hash, ""].join("|");
}

export function taxAuthorityQrPng(content: string): Promise<Buffer> {
  return QRCode.toBuffer(content, { type: "png", margin: 1, width: 240, errorCorrectionLevel: "M" });
}
