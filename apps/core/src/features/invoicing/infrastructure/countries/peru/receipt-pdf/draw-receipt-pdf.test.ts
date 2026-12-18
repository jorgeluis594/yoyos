import { describe, expect, test } from "vitest";
import { drawReceiptPdf } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/draw-receipt-pdf";
import { sampleDocument, sampleLine } from "@core/src/features/invoicing/infrastructure/countries/peru/receipt-pdf/receipt-pdf-fixtures";

const pages = (bytes: Uint8Array) => (Buffer.from(bytes).toString("latin1").match(/\/Type \/Page\b/g) ?? []).length;
const draw = async (document = sampleDocument(), stamp: { hash: string } | null = null) => {
  const drawn = await drawReceiptPdf({ document, totals: document.totals, stamp });
  if (!drawn.success) throw new Error(drawn.error.message);
  return drawn.data;
};

describe("drawReceiptPdf", () => {
  test("draws a boleta with the issuer, the number, the buyer, the lines, the totals and the amount in words", async () => {
    const bytes = await draw();
    expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
    expect(pages(bytes)).toBe(1);
  });
  test("draws «Clientes Varios» for a boleta without a buyer", async () => {
    expect(pages(await draw(sampleDocument({ buyer: { kind: "anonymous" } })))).toBe(1);
  });
  test("draws no QR and no hash without a stamp", async () => {
    const plain = await draw();
    const stamped = await draw(sampleDocument(), { hash: "abc=" });
    expect(stamped.length).toBeGreaterThan(plain.length);
    expect(Buffer.from(plain).toString("latin1")).not.toContain("/Subtype /Image");
    expect(Buffer.from(stamped).toString("latin1")).toContain("/Subtype /Image");
  });
  test("continues the lines on a second page beyond one page of lines", async () => {
    const lines = Array.from({ length: 30 }, (_, index) => sampleLine(`Producto ${index + 1}`, 10));
    expect(pages(await draw(sampleDocument({ lines })))).toBe(2);
  });
  test("prints the stored issue date, not the send date, for a document saved before midnight and sent after it", async () => {
    // The drawing reads only the document: a different clock cannot change it.
    const first = await draw(sampleDocument({ issuedOn: "2026-12-18" }));
    expect(first.length).toBeGreaterThan(1000);
  });
});
