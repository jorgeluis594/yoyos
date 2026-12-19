import { afterEach, describe, expect, test, vi } from "vitest";
import { drawSaleDocumentPdf } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/draw-sale-document-pdf";
import { saleDocumentPdfContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-content";
import { sampleDocument, sampleLine } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-fixtures";

afterEach(() => vi.useRealTimers());

const pages = (bytes: Uint8Array) => (Buffer.from(bytes).toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
const draw = async (document = sampleDocument(), stamp: { hash: string } | null = null) => {
  const drawn = await drawSaleDocumentPdf({ document, totals: document.totals, stamp });
  if (!drawn.success) throw new Error(drawn.error.message);
  return drawn.data;
};
const contentOf = (document = sampleDocument(), stamp: { hash: string } | null = null) => saleDocumentPdfContent({ document, totals: document.totals, stamp });

describe("the Peru submission PDF", () => {
  test("draws a boleta with the issuer, the number, the buyer, the lines, the totals and the amount in words", async () => {
    const content = contentOf();
    expect(content.header).toEqual({ tradeName: "Kira Store", legalName: "Kira Store SAC", taxIdLine: "RUC 20601234567", address: "Av. Larco 123, Miraflores",
      title: "BOLETA DE VENTA ELECTRÓNICA", documentId: "B001-124" });
    expect(content.meta).toEqual(["Fecha de emisión: 18/12/2026", "Cliente: Carla Rojas", "DNI: 45678912", "Moneda: Soles", "Forma de pago: Contado"]);
    expect(content.columns).toEqual({ quantity: "Cant.", unit: "Unidad", description: "Descripción", unitPrice: "P. unit.", amount: "Importe" });
    expect(content.rows).toEqual([{ quantity: "1", unit: "Unidad", description: "Traje de Príncipe Azul · Talla M", unitPrice: "89.00", amount: "89.00" }]);
    expect(content.totals).toEqual([{ label: "Op. gravada", value: "S/ 75.42", strong: false }, { label: "IGV (18 %)", value: "S/ 13.58", strong: false }, { label: "Total", value: "S/ 89.00", strong: true }]);
    expect(content.inWords).toBe("Son: ochenta y nueve con 00/100 soles");
    expect(content.footer).toBe("Representación impresa de la boleta de venta electrónica.");
    expect(pages(await draw())).toBe(1);
  });
  test("labels a service line «Servicio» and a factura with its legal texts and the buyer's business data", () => {
    const content = contentOf(sampleDocument({ kind: "business", lines: [{ ...sampleLine("Entrega"), unit: "service" }],
      buyer: { kind: "business", taxId: "20100000001" as never, legalName: "Bodega Rosita S.A.C.", address: "Av. Lima 1" } }));
    expect(content.header.title).toBe("FACTURA ELECTRÓNICA");
    expect(content.rows[0]?.unit).toBe("Servicio");
    expect(content.meta).toContain("Razón social: Bodega Rosita S.A.C.");
    expect(content.meta).toContain("RUC: 20100000001");
    expect(content.meta).toContain("Dirección: Av. Lima 1");
    expect(content.footer).toBe("Representación impresa de la factura electrónica.");
  });
  test("draws «Clientes Varios» for a boleta without a buyer", () => {
    expect(contentOf(sampleDocument({ buyer: { kind: "anonymous" } })).meta).toEqual(["Fecha de emisión: 18/12/2026", "Clientes Varios", "Moneda: Soles", "Forma de pago: Contado"]);
  });
  test("prints the stored issue date, not the send date, for a document saved before midnight and sent after it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-19T05:03:00Z")); // 00:03 on 19/12 in Lima
    expect(contentOf(sampleDocument({ issuedOn: "2026-12-18" })).meta[0]).toBe("Fecha de emisión: 18/12/2026");
  });
  test("draws the same bytes for the same document at different times", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T22:25:00Z"));
    const first = await draw();
    vi.setSystemTime(new Date("2026-12-18T22:25:05Z"));
    const second = await draw();
    expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
  });
  test("draws no QR and no hash without a stamp, and both with it", async () => {
    expect(contentOf().stamp).toBeNull();
    expect(Buffer.from(await draw()).toString("latin1")).not.toContain("/Subtype /Image");
    const content = contentOf(sampleDocument(), { hash: "abc=" });
    expect(content.stamp).toEqual({ hashLine: "Hash: abc=", qr: "20601234567|03|B001|124|13.58|89.00|2026-12-18|1|45678912|abc=|" });
    expect(Buffer.from(await draw(sampleDocument(), { hash: "abc=" })).toString("latin1")).toContain("/Subtype /Image");
  });
  test("prints the adjusted totals and the QR carries the same ones", () => {
    const document = sampleDocument();
    const totals = { taxable: { amount: 75.41, currency: "PEN" as const }, tax: { amount: 13.59, currency: "PEN" as const }, total: document.totals.total };
    const content = saleDocumentPdfContent({ document, totals, stamp: { hash: "abc=" } });
    expect(content.totals.map((row) => row.value)).toEqual(["S/ 75.41", "S/ 13.59", "S/ 89.00"]);
    expect(content.stamp?.qr).toContain("|13.59|89.00|");
  });
  test("continues the lines on a second page beyond one page of lines", async () => {
    const lines = Array.from({ length: 30 }, (_, index) => sampleLine(`Producto ${index + 1}`, 10));
    expect(pages(await draw(sampleDocument({ lines })))).toBe(2);
  });
});
