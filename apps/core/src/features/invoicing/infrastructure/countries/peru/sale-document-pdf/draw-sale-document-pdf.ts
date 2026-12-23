import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import PDFDocument from "pdfkit";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DrawSaleDocumentPdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import { saleDocumentPdfContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-content";
import type { PrintableSaleDocument } from "@core/src/features/invoicing/application/printable-sale-document";
import { taxAuthorityQrPng } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/tax-authority-qr";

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
const totalRowHeight = 16;
const withUnit = { quantity: { x: margin, width: 40 }, unit: { x: margin + 40, width: 55 }, description: { x: margin + 95, width: 235 },
  unitPrice: { x: margin + 330, width: 90 }, amount: { x: margin + 420, width: contentWidth - 420 } };
/** A nota de venta has no unit column: its description takes the room. */
const withoutUnit = { ...withUnit, unit: { x: margin + 40, width: 0 }, description: { x: margin + 40, width: 290 } };
type Columns = typeof withUnit;
const columnsOf = (content: PrintableSaleDocument): Columns => content.columns.unit === null ? withoutUnit : withUnit;

function drawHeader(pdf: PDFKit.PDFDocument, { header }: PrintableSaleDocument): number {
  const boxWidth = 190;
  const textWidth = contentWidth - boxWidth - 16;
  pdf.font("bold").fontSize(13);
  let y = margin;
  if (header.tradeName) { pdf.text(header.tradeName, margin, y, { width: textWidth }); y = pdf.y; }
  pdf.font(header.tradeName ? "regular" : "bold").fontSize(header.tradeName ? 9 : 13).text(header.legalName, margin, y + 2, { width: textWidth });
  pdf.font("regular").fontSize(9);
  if (header.taxIdLine) pdf.text(header.taxIdLine, margin, pdf.y + 2, { width: textWidth });
  if (header.address) pdf.text(header.address, margin, pdf.y + 2, { width: textWidth });
  const textBottom = pdf.y;
  const boxX = pageWidth - margin - boxWidth;
  pdf.rect(boxX, margin, boxWidth, 78).lineWidth(1).stroke("#000000");
  if (header.taxIdLine) pdf.font("regular").fontSize(10).text(header.taxIdLine, boxX, margin + 10, { width: boxWidth, align: "center" });
  pdf.font("bold").fontSize(10).text(header.title, boxX + 6, margin + (header.taxIdLine ? 28 : 20), { width: boxWidth - 12, align: "center" });
  pdf.font("bold").fontSize(12).text(header.documentId, boxX, margin + 58, { width: boxWidth, align: "center" });
  return Math.max(textBottom, margin + 78) + 14;
}

function drawMeta(pdf: PDFKit.PDFDocument, { meta }: PrintableSaleDocument, top: number): number {
  pdf.font("regular").fontSize(9);
  let y = top;
  for (const line of meta) {
    pdf.text(line, margin, y, { width: contentWidth });
    y = pdf.y + 2;
  }
  return y + 8;
}

function drawTableHead(pdf: PDFKit.PDFDocument, labels: PrintableSaleDocument["columns"], columns: Columns, y: number): number {
  pdf.rect(margin, y, contentWidth, 18).fill("#eeeeee");
  pdf.fillColor("#000000").font("bold").fontSize(8.5);
  pdf.text(labels.quantity, columns.quantity.x + 4, y + 5, { width: columns.quantity.width - 4 });
  if (labels.unit !== null) pdf.text(labels.unit, columns.unit.x, y + 5, { width: columns.unit.width });
  pdf.text(labels.description, columns.description.x, y + 5, { width: columns.description.width });
  pdf.text(labels.unitPrice, columns.unitPrice.x, y + 5, { width: columns.unitPrice.width, align: "right" });
  pdf.text(labels.amount, columns.amount.x, y + 5, { width: columns.amount.width - 4, align: "right" });
  return y + 24;
}

type Row = PrintableSaleDocument["rows"][number];

function lineHeight(pdf: PDFKit.PDFDocument, row: Row, columns: Columns): number {
  pdf.font("regular").fontSize(8.5);
  const note = row.note ? pdf.heightOfString(row.note, { width: columns.description.width }) : 0;
  return Math.max(14, pdf.heightOfString(row.description, { width: columns.description.width }) + note + 4);
}

function drawLine(pdf: PDFKit.PDFDocument, row: Row, columns: Columns, y: number, height: number): void {
  pdf.font("regular").fontSize(8.5).fillColor("#000000");
  pdf.text(row.quantity, columns.quantity.x + 4, y, { width: columns.quantity.width - 4 });
  if (row.unit !== null) pdf.text(row.unit, columns.unit.x, y, { width: columns.unit.width });
  pdf.text(row.description, columns.description.x, y, { width: columns.description.width });
  if (row.note) pdf.fillColor("#444444").text(row.note, columns.description.x, pdf.y, { width: columns.description.width }).fillColor("#000000");
  pdf.text(row.unitPrice, columns.unitPrice.x, y, { width: columns.unitPrice.width, align: "right" });
  pdf.text(row.amount, columns.amount.x, y, { width: columns.amount.width - 4, align: "right" });
  pdf.moveTo(margin, y + height - 2).lineTo(margin + contentWidth, y + height - 2).lineWidth(0.3).stroke("#cccccc");
}

async function drawTotals(pdf: PDFKit.PDFDocument, content: PrintableSaleDocument, columns: Columns, top: number): Promise<void> {
  const labelX = margin + 300;
  let y = top;
  for (const { label, value, strong } of content.totals) {
    pdf.font(strong ? "bold" : "regular").fontSize(9.5).fillColor("#000000");
    pdf.text(label, labelX, y, { width: 120 }).text(value, labelX + 120, y, { width: columns.amount.width - 4, align: "right" });
    y += totalRowHeight;
  }
  pdf.font("regular").fontSize(9).text(content.inWords, margin, y + 6, { width: contentWidth });
  const afterWords = pdf.y + 12;
  let footerY = afterWords;
  if (content.stamp) {
    pdf.image(await taxAuthorityQrPng(content.stamp.qr), margin, afterWords, { width: 80, height: 80 });
    pdf.font("regular").fontSize(7.5).text(content.stamp.hashLine, margin + 92, afterWords + 6, { width: contentWidth - 92 });
    footerY = afterWords + 88;
  }
  pdf.font("regular").fontSize(8).fillColor("#444444").text(content.footer, margin, footerY, { width: contentWidth });
}

async function render(pdf: PDFKit.PDFDocument, content: PrintableSaleDocument): Promise<void> {
  pdf.addPage();
  const columns = columnsOf(content);
  let y = drawMeta(pdf, content, drawHeader(pdf, content));
  y = drawTableHead(pdf, content.columns, columns, y);
  for (const row of content.rows) {
    const height = lineHeight(pdf, row, columns);
    if (y + height > bottom) { pdf.addPage(); y = drawTableHead(pdf, content.columns, columns, margin); }
    drawLine(pdf, row, columns, y, height);
    y += height;
  }
  if (y + totalsHeight + (content.hasOrderDiscount ? totalRowHeight : 0) > bottom) { pdf.addPage(); y = margin; }
  await drawTotals(pdf, content, columns, y + 8);
}

/** The A4 document of a country's content. The dates come from the stored document, never the clock, so the same document always draws the same bytes. */
export async function drawPdfContent(title: string, issuedOn: string, content: PrintableSaleDocument): Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>> {
  try {
    const { regular, bold } = loadFonts();
    const issueDate = new Date(`${issuedOn}T00:00:00Z`);
    const pdf = new PDFDocument({ autoFirstPage: false, size: "A4", margin, compress: true, info: { Title: title, CreationDate: issueDate, ModDate: issueDate } });
    pdf.registerFont("regular", regular);
    pdf.registerFont("bold", bold);
    const chunks: Buffer[] = [];
    const finished = new Promise<Buffer>((resolve, reject) => {
      pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
      pdf.on("end", () => resolve(Buffer.concat(chunks)));
      pdf.on("error", reject);
    });
    await render(pdf, content);
    pdf.end();
    return ok(new Uint8Array(await finished));
  } catch (cause) {
    return err({ code: "PDF_RENDER_FAILED", message: cause instanceof Error ? cause.message : "The document PDF could not be drawn" });
  }
}

/** The Peru printed document: A4, the lines continue on more pages when they do not fit, the totals follow the last line. QR and hash only with the provider's stamp. */
export const drawSaleDocumentPdf: DrawSaleDocumentPdf = (input) => drawPdfContent(`${input.document.series}-${input.document.number}`, input.document.issuedOn, saleDocumentPdfContent(input));
