import { describe, expect, test } from "vitest";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import { canonicalSaleDocumentJson } from "@core/src/features/invoicing/domain/sale-document-digest";
import { buildSaleDocumentLines } from "@core/src/features/invoicing/domain/sale-document-lines";
import { netUnitPriceOf, orderDiscountOf, type DocumentNumber, type Series, type TaxSnapshot } from "@core/src/features/invoicing/domain/sale-document";
import { salesNoteLinesOf, type SalesNoteSnapshot } from "@core/src/features/invoicing/domain/sales-note";
import { documentFromJson, documentJson, salesNoteDocumentJson, salesNoteSnapshotFromJson } from "@core/src/features/invoicing/infrastructure/sale-document-rows";
import { factproBodyOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/factpro-payload";
import { factproV2BodyOf } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v2/factpro-v2-payload";
import { signedXmlFor, type Calculation, type DocumentBody } from "@core/src/features/invoicing/infrastructure/countries/peru/factpro/v3/fake-factpro-server";
import { salesNotePdfContent, saleDocumentPdfContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-content";
import { sampleDocument } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-fixtures";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const item = (name: string, quantity: number, regular: number, unit: number, share: number) => ({
  id: name, variantId: name, productName: name, variantAttributes: {}, sku: null, quantity, unitPrice: money(unit), subtotal: money(Math.round(unit * quantity * 100) / 100), stockDeductedQuantity: 0,
  discounts: { regularUnitPrice: money(regular), promotion: null, manual: null, orderShare: money(share) },
});
const orderOf = (items: ReturnType<typeof item>[], deliveryCharge: number, total: number): OrderForSaleDocument =>
  ({ id: "o", number: 1042, cancelled: false, items, taxSubmissionLock: null, billing: null, total: money(total), deliveryCharge: money(deliveryCharge),
    delivery: null, extraFeeCharge: money(0) } as unknown as OrderForSaleDocument);
const built = (order: OrderForSaleDocument) => {
  const result = buildSaleDocumentLines(order, peruRules);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
};

/** 2 polos at S/ 50.00 with 20 %, 10 % on the order and S/ 10.00 of delivery. */
const reference = () => built(orderOf([item("Polo", 2, 50, 40, 8)], 10, 82));
/** 3 units whose S/ 68.63 do not divide into cents. */
const remainder = () => built(orderOf([item("Polo", 3, 29.9, 25.42, 7.63)], 0, 68.63));

const documentOf = ({ lines, totals }: ReturnType<typeof built>): TaxSnapshot => sampleDocument({ lines, totals });
const noteOf = ({ lines, totals }: ReturnType<typeof built>): SalesNoteSnapshot => ({ series: "NV01" as Series, number: 15 as DocumentNumber, issuedOn: "2026-12-23",
  issuer: { kind: "company", name: "Kira Store" }, customerName: null, lines: salesNoteLinesOf(lines), total: totals.total, currency: "PEN" });

const signedAmounts = (body: DocumentBody, calculation: Calculation) => {
  const xml = signedXmlFor(body, { calculation });
  const read = (tag: string) => Number(new RegExp(`<cbc:${tag} currencyID="PEN">([0-9.]+)<`).exec(xml)?.[1]);
  return { total: read("PayableAmount"), taxable: read("TaxableAmount") };
};

describe("sale documents with discounts", () => {
  test("the net lines and their tax add up to the order total", () => {
    const { lines, totals } = reference();
    expect(lines[0]).toMatchObject({ quantity: 2, unitPrice: money(50), productDiscount: money(20), orderDiscountShare: money(8), total: money(72) });
    expect(lines.map((line) => line.total.amount)).toEqual([72, 10]);
    expect(lines.reduce((sum, line) => sum + Math.round((line.base.amount + line.tax.amount) * 100), 0)).toBe(8200);
    expect(totals.total.amount).toBe(82);
    expect(orderDiscountOf(lines)).toBe(8);
  });

  test("the provider's total is the order's when it adds the lines and when it multiplies the price", () => {
    const document = documentOf(remainder());
    expect(netUnitPriceOf(document.lines[0]!)).toBe(22.8766666667);
    const v2 = factproV2BodyOf(document, new Date("2026-12-23T12:00:00Z")) as unknown as DocumentBody;
    const v3 = factproBodyOf(document) as unknown as DocumentBody;
    const expected = { total: 68.63, taxable: document.totals.taxable.amount };
    expect(signedAmounts(v2, "add")).toEqual(expected);
    expect(signedAmounts(v2, "multiply")).toEqual(expected);
    expect(signedAmounts(v3, "multiply")).toEqual(expected);
    expect(JSON.stringify(v2)).not.toContain("descuento");
  });

  test("leaves out a line at zero and has no delivery line when the delivery is given", () => {
    const { lines, totals } = built(orderOf([item("Polo", 1, 50, 50, 0), item("Regalo", 1, 20, 0, 0)], 0, 50));
    expect(lines.map((line) => line.description)).toEqual(["Polo"]);
    expect(lines[0]).not.toHaveProperty("productDiscount");
    expect(totals.total.amount).toBe(50);
  });

  test("the boleta, the factura and the nota de venta show the promotion, the order discount and the total", () => {
    const data = reference();
    const tax = documentOf(data);
    for (const content of [saleDocumentPdfContent({ document: tax, totals: tax.totals, stamp: null }),
      saleDocumentPdfContent({ document: { ...tax, kind: "business" }, totals: tax.totals, stamp: null }), salesNotePdfContent(noteOf(data))]) {
      expect(content.rows[0]).toMatchObject({ unitPrice: "50.00", amount: "80.00", note: "Descuento: −S/ 20.00" });
      expect(content.totals[0]).toEqual({ label: "Descuento", value: "−S/ 8.00", strong: false });
      expect(content.totals.at(-1)?.value).toBe("S/ 82.00");
    }
  });

  test("a document stored before discounts still reads", () => {
    const document = sampleDocument();
    const read = documentFromJson(documentJson(document));
    expect(read).toEqual({ success: true, data: document });
    expect(canonicalSaleDocumentJson("consumer", document.lines, document.totals))
      .toBe('{"kind":"consumer","lines":[["Traje de Príncipe Azul · Talla M","product",1,89,89,75.42,13.58,null]],"totals":[75.42,13.58,89]}');
    const content = saleDocumentPdfContent({ document, totals: document.totals, stamp: null });
    expect(content.rows[0]).not.toHaveProperty("note");
    expect(content.totals.map((row) => row.label)).toEqual(["Op. gravada", "IGV (18 %)", "Total"]);
  });

  test("a stored document and note keep their discounts", () => {
    const data = reference();
    expect(documentFromJson(documentJson(documentOf(data)))).toEqual({ success: true, data: documentOf(data) });
    expect(salesNoteSnapshotFromJson(salesNoteDocumentJson(noteOf(data)))).toEqual({ success: true, data: noteOf(data) });
  });
});
