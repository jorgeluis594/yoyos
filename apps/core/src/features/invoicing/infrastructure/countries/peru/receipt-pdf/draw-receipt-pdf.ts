import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import PDFDocument from "pdfkit";
import { err, ok } from "@shared/functional";
import type { ReceiptDocument, ReceiptLine, ReceiptTotals } from "@core/src/features/invoicing/domain/receipt";
import type { DrawReceiptPdf } from "@core/src/features/invoicing/application/download-receipt-file";
import { amountInWords } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/amount-in-words";
import { receiptPdfTexts as texts } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/receipt-pdf-texts";
import { taxAuthorityQrContent, taxAuthorityQrPng } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/tax-authority-qr";

/** The web bundle moves this file, so the fonts are found from the working directory: the server, the worker and the tests all run from `apps/core`, where `assets/` lives. */
const fontPath = (file: string) => resolve(process.cwd(), "assets/fonts", file);
/** Read once per process; every document registers the fonts from these buffers. */
let fonts: Readonly<{ regular: Buffer; bold: Buffer }> | null = null;
const loadFonts = () => fonts ??= { regular: readFileSync(fontPath("InterVariable.ttf")), bold: readFileSync(fontPath("Inter-Bold.ttf")) };

const margin = 40;
const pageWidth = 595.28;
const pageHeight = 841.89;
const contentWidth = pageWidth - 2 * margin;
const bottom = pageHeight - margin - 20;
/** The totals, the amount in words, the QR zone and the footer. The QR zone is always reserved so a reprint with the stamp keeps the same pages. */
const totalsHeight = 188;
const columns = { quantity: { x: margin, width: 40 }, unit: { x: margin + 40, width: 55 }, description: { x: margin + 95, width: 235 },
  unitPrice: { x: margin + 330, width: 90 }, amount: { x: margin + 420, width: contentWidth - 420 } };

const money = (value: number) => `${texts.currencySymbol} ${value.toFixed(2)}`;
/** The stored issue date `2026-12-18` as printed: `18/12/2026`. The send date never reaches it. */
const dateOf = (issuedOn: string) => issuedOn.split("-").reverse().join("/");

function buyerLines(document: ReceiptDocument): readonly string[] {
  const { buyer } = document;
  switch (buyer.kind) {
    case "anonymous": return [texts.anonymousBuyer];
    case "person": return [`${texts.buyerName}: ${buyer.name}`, `${texts.documentType[buyer.document.type]}: ${buyer.document.number}`];
    case "business": return [`${texts.buyerLegalName}: ${buyer.legalName}`, `${texts.taxId}: ${buyer.taxId}`, ...(buyer.address ? [`${texts.buyerAddress}: ${buyer.address}`] : [])];
  }
}

function drawHeader(pdf: PDFKit.PDFDocument, document: ReceiptDocument): number {
  const { issuer } = document;
  const boxWidth = 190;
  const textWidth = contentWidth - boxWidth - 16;
  pdf.font("bold").fontSize(13);
  let y = margin;
  if (issuer.tradeName) { pdf.text(issuer.tradeName, margin, y, { width: textWidth }); y = pdf.y; }
  pdf.font(issuer.tradeName ? "regular" : "bold").fontSize(issuer.tradeName ? 9 : 13).text(issuer.legalName, margin, y + 2, { width: textWidth });
  pdf.font("regular").fontSize(9).text(`${texts.taxId} ${issuer.taxId}`, margin, pdf.y + 2, { width: textWidth }).text(issuer.address, margin, pdf.y + 2, { width: textWidth });
  const textBottom = pdf.y;
  const boxX = pageWidth - margin - boxWidth;
  pdf.rect(boxX, margin, boxWidth, 78).lineWidth(1).stroke("#000000");
  pdf.font("regular").fontSize(10).text(`${texts.taxId} ${issuer.taxId}`, boxX, margin + 10, { width: boxWidth, align: "center" });
  pdf.font("bold").fontSize(10).text(texts.title[document.receiptKind], boxX + 6, margin + 28, { width: boxWidth - 12, align: "center" });
  pdf.font("bold").fontSize(12).text(`${document.series}-${document.number}`, boxX, margin + 58, { width: boxWidth, align: "center" });
  return Math.max(textBottom, margin + 78) + 14;
}

function drawMeta(pdf: PDFKit.PDFDocument, document: ReceiptDocument, top: number): number {
  pdf.font("regular").fontSize(9);
  let y = top;
  for (const line of [`${texts.issueDate}: ${dateOf(document.issuedOn)}`, ...buyerLines(document), texts.currency, texts.payment]) {
    pdf.text(line, margin, y, { width: contentWidth });
    y = pdf.y + 2;
  }
  return y + 8;
}

function drawTableHead(pdf: PDFKit.PDFDocument, y: number): number {
  pdf.rect(margin, y, contentWidth, 18).fill("#eeeeee");
  pdf.fillColor("#000000").font("bold").fontSize(8.5);
  const labels = texts.columns;
  pdf.text(labels.quantity, columns.quantity.x + 4, y + 5, { width: columns.quantity.width - 4 });
  pdf.text(labels.unit, columns.unit.x, y + 5, { width: columns.unit.width });
  pdf.text(labels.description, columns.description.x, y + 5, { width: columns.description.width });
  pdf.text(labels.unitPrice, columns.unitPrice.x, y + 5, { width: columns.unitPrice.width, align: "right" });
  pdf.text(labels.amount, columns.amount.x, y + 5, { width: columns.amount.width - 4, align: "right" });
  return y + 24;
}

function lineHeight(pdf: PDFKit.PDFDocument, line: ReceiptLine): number {
  pdf.font("regular").fontSize(8.5);
  return Math.max(14, pdf.heightOfString(line.description, { width: columns.description.width }) + 4);
}

function drawLine(pdf: PDFKit.PDFDocument, line: ReceiptLine, y: number, height: number): void {
  pdf.font("regular").fontSize(8.5).fillColor("#000000");
  pdf.text(String(line.quantity), columns.quantity.x + 4, y, { width: columns.quantity.width - 4 });
  pdf.text(texts.units[line.unit], columns.unit.x, y, { width: columns.unit.width });
  pdf.text(line.description, columns.description.x, y, { width: columns.description.width });
  pdf.text(line.unitPrice.amount.toFixed(2), columns.unitPrice.x, y, { width: columns.unitPrice.width, align: "right" });
  pdf.text(line.total.amount.toFixed(2), columns.amount.x, y, { width: columns.amount.width - 4, align: "right" });
  pdf.moveTo(margin, y + height - 2).lineTo(margin + contentWidth, y + height - 2).lineWidth(0.3).stroke("#cccccc");
}

async function drawTotals(pdf: PDFKit.PDFDocument, document: ReceiptDocument, totals: ReceiptTotals, stamp: Readonly<{ hash: string }> | null, top: number): Promise<void> {
  const labelX = margin + 300;
  const rows: readonly (readonly [string, number, boolean])[] = [[texts.taxable, totals.taxable.amount, false], [texts.tax, totals.tax.amount, false], [texts.total, totals.total.amount, true]];
  let y = top;
  for (const [label, value, strong] of rows) {
    pdf.font(strong ? "bold" : "regular").fontSize(9.5).fillColor("#000000");
    pdf.text(label, labelX, y, { width: 120 }).text(money(value), labelX + 120, y, { width: columns.amount.width - 4, align: "right" });
    y += 16;
  }
  pdf.font("regular").fontSize(9).text(`${texts.inWords}: ${amountInWords(totals.total.amount)}`, margin, y + 6, { width: contentWidth });
  const afterWords = pdf.y + 12;
  let footerY = afterWords;
  if (stamp) {
    const qr = await taxAuthorityQrPng(taxAuthorityQrContent(document, stamp.hash));
    pdf.image(qr, margin, afterWords, { width: 80, height: 80 });
    pdf.font("regular").fontSize(7.5).text(`${texts.hash}: ${stamp.hash}`, margin + 92, afterWords + 6, { width: contentWidth - 92 });
    footerY = afterWords + 88;
  }
  pdf.font("regular").fontSize(8).fillColor("#444444").text(texts.footer[document.receiptKind], margin, footerY, { width: contentWidth });
}

async function render(pdf: PDFKit.PDFDocument, input: Parameters<DrawReceiptPdf>[0]): Promise<void> {
  const { document, totals, stamp } = input;
  pdf.addPage();
  let y = drawMeta(pdf, document, drawHeader(pdf, document));
  y = drawTableHead(pdf, y);
  for (const line of document.lines) {
    const height = lineHeight(pdf, line);
    if (y + height > bottom) { pdf.addPage(); y = drawTableHead(pdf, margin); }
    drawLine(pdf, line, y, height);
    y += height;
  }
  if (y + totalsHeight > bottom) { pdf.addPage(); y = margin; }
  await drawTotals(pdf, document, totals, stamp, y + 8);
}

/** The Peru printed document: A4, the lines continue on more pages when they do not fit, the totals follow the last line. QR and hash only with the provider's stamp. */
export const drawReceiptPdf: DrawReceiptPdf = async (input) => {
  try {
    const { regular, bold } = loadFonts();
    const pdf = new PDFDocument({ autoFirstPage: false, size: "A4", margin, compress: true, info: { Title: `${input.document.series}-${input.document.number}` } });
    pdf.registerFont("regular", regular);
    pdf.registerFont("bold", bold);
    const chunks: Buffer[] = [];
    const finished = new Promise<Buffer>((resolve, reject) => {
      pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
      pdf.on("end", () => resolve(Buffer.concat(chunks)));
      pdf.on("error", reject);
    });
    await render(pdf, input);
    pdf.end();
    return ok(new Uint8Array(await finished));
  } catch (cause) {
    return err({ code: "PDF_RENDER_FAILED", message: cause instanceof Error ? cause.message : "The receipt PDF could not be drawn" });
  }
};
