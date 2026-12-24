import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TicketContent } from "@core/src/features/in-store-sales/application/ticket-content";

/** The server, the worker and the tests run from `apps/core`, where `assets/` lives. */
const fontPath = (file: string) => resolve(process.cwd(), "assets/fonts", file);
let fonts: Readonly<{ regular: Buffer; bold: Buffer }> | null = null;
const loadFonts = () => fonts ??= { regular: readFileSync(fontPath("InterVariable.ttf")), bold: readFileSync(fontPath("Inter-Bold.ttf")) };

const points = (millimetres: number) => millimetres * 72 / 25.4;
/** An 80 mm roll, printed on 72 mm of it (assumed, to be checked on a printer). */
const pageWidth = points(80);
const width = points(72);
const left = (pageWidth - width) / 2;
const edge = points(4);
const qrSize = points(30);
/** Taller than any sale: the measuring pass must never break the page. */
const measuringHeight = 14_400;

type Pdf = PDFKit.PDFDocument;
type Style = Readonly<{ bold?: boolean; size?: number; align?: "left" | "center" }>;

/** Writes a text that wraps to the width and returns where the next one starts. */
function line(pdf: Pdf, value: string, y: number, { bold = false, size = 8, align = "left" }: Style = {}): number {
  if (!value) return y;
  pdf.font(bold ? "bold" : "regular").fontSize(size).text(value, left, y, { width, align });
  return pdf.y + 1.5;
}

/** A label that wraps on the left and an amount that is never cut on the right. */
function pair(pdf: Pdf, label: string, value: string, y: number, { bold = false, size = 8 }: Style = {}): number {
  pdf.font(bold ? "bold" : "regular").fontSize(size);
  const valueWidth = Math.ceil(pdf.widthOfString(value)) + 1;
  pdf.text(label, left, y, { width: width - valueWidth - 6 });
  const end = pdf.y;
  pdf.text(value, left + width - valueWidth, y, { width: valueWidth, lineBreak: false });
  return Math.max(end, y + pdf.currentLineHeight()) + 1.5;
}

function rule(pdf: Pdf, y: number): number {
  pdf.moveTo(left, y + 2).lineTo(left + width, y + 2).dash(2, { space: 2 }).lineWidth(0.5).stroke("#000000").undash();
  return y + 6;
}

/** Draws the whole ticket and returns where it ends. */
function render(pdf: Pdf, { document, branchLines, payments, attendedBy }: TicketContent, qr: Buffer | null): number {
  const { header } = document;
  let y = edge;
  if (header.tradeName) y = line(pdf, header.tradeName, y, { bold: true, size: 11, align: "center" });
  y = line(pdf, header.legalName, y, { bold: !header.tradeName, size: header.tradeName ? 8 : 11, align: "center" });
  y = line(pdf, header.taxIdLine ?? "", y, { align: "center" });
  y = line(pdf, header.address ?? "", y, { align: "center" });
  for (const branchLine of branchLines) y = line(pdf, branchLine, y, { align: "center" });
  y = line(pdf, header.title, y + 3, { bold: true, size: 9.5, align: "center" });
  y = line(pdf, header.documentId, y, { bold: true, size: 9.5, align: "center" });
  y += 3;
  for (const meta of document.meta) y = line(pdf, meta, y);
  y = rule(pdf, y);
  for (const row of document.rows) {
    y = line(pdf, row.description, y);
    y = pair(pdf, [row.quantity, row.unit, "x", row.unitPrice].filter(Boolean).join(" "), row.amount, y);
    y += 1.5;
  }
  y = rule(pdf, y);
  for (const total of document.totals) y = pair(pdf, total.label, total.value, y, { bold: total.strong, size: total.strong ? 10 : 8 });
  y = line(pdf, document.inWords, y + 2);
  if (payments.lines.length > 0) {
    y = line(pdf, payments.title, y + 4, { bold: true });
    for (const payment of payments.lines) y = pair(pdf, payment.label, payment.value, y);
  }
  y = line(pdf, attendedBy ?? "", y + 4);
  if (document.stamp && qr) {
    pdf.image(qr, left + (width - qrSize) / 2, y + 4, { width: qrSize, height: qrSize });
    y = line(pdf, document.stamp.hashLine, y + qrSize + 8, { size: 7, align: "center" });
  }
  return line(pdf, document.footer, y + 4, { align: "center" });
}

function documentOf(height: number, date: Date): Pdf {
  const { regular, bold } = loadFonts();
  const pdf = new PDFDocument({ autoFirstPage: false, compress: true, info: { CreationDate: date, ModDate: date } });
  pdf.registerFont("regular", regular);
  pdf.registerFont("bold", bold);
  pdf.addPage({ size: [pageWidth, height], margin: 0 });
  return pdf;
}

/** One page as tall as its content: it is measured first and drawn second. */
export async function drawTicketPdf(content: TicketContent, issuedAt: Date): Promise<Result<Uint8Array, Readonly<{ code: "PDF_RENDER_FAILED"; message: string }>>> {
  try {
    const qr = content.document.stamp ? await QRCode.toBuffer(content.document.stamp.qr, { type: "png", margin: 1, width: 240, errorCorrectionLevel: "M" }) : null;
    const height = Math.ceil(render(documentOf(measuringHeight, issuedAt), content, qr) + edge);
    const pdf = documentOf(height, issuedAt);
    const chunks: Buffer[] = [];
    const finished = new Promise<Buffer>((resolve, reject) => {
      pdf.on("data", (chunk: Buffer) => chunks.push(chunk));
      pdf.on("end", () => resolve(Buffer.concat(chunks)));
      pdf.on("error", reject);
    });
    render(pdf, content, qr);
    pdf.end();
    return ok(new Uint8Array(await finished));
  } catch (cause) {
    return err({ code: "PDF_RENDER_FAILED", message: cause instanceof Error ? cause.message : "The ticket could not be drawn" });
  }
}
