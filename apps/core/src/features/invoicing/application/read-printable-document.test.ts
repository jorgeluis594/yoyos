import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { PrintableSaleDocument } from "@core/src/features/invoicing/application/printable-sale-document";
import { readPrintableDocument, type ReadPrintableDocumentDeps } from "@core/src/features/invoicing/application/read-printable-document";

const access = { companyId: "company", userId: "ana", country: "PE" };
const taxDocument = { footer: "boleta" } as PrintableSaleDocument;
const salesNote = { footer: "nota" } as PrintableSaleDocument;

const dependencies = (status: string | null, note = true, on = true): ReadPrintableDocumentDeps => ({
  contentOf: () => on ? { taxDocument: () => taxDocument, salesNote: () => salesNote } : null,
  findOrderTaxDocumentId: async () => ok(status ? "tax" as never : null),
  findTaxSubmission: async () => ok({ submission: { status, document: { totals: {} }, provider: null }, document: {} } as never),
  findOrderDocumentKinds: async () => ok({ taxDocument: status !== null, salesNote: note ? "note" as never : null }),
  findSalesNote: async () => ok({ snapshot: {} } as never),
});
const read = (deps: ReadPrintableDocumentDeps) => readPrintableDocument({ orderId: "order" as OrderId }, access, deps);

test("the ticket prefers the tax document over the nota de venta", async () => {
  expect(await read(dependencies("queued"))).toEqual(ok(taxDocument));
  expect(await read(dependencies(null))).toEqual(ok(salesNote));
  expect(await read(dependencies(null, false))).toEqual(ok(null));
});

test("a rejected document is not printed", async () => {
  expect(await read(dependencies("rejected"))).toEqual(ok(salesNote));
  expect(await read(dependencies("rejected", false))).toEqual(ok(null));
});

test("a document where invoicing is off is unavailable, never a sale without voucher", async () => {
  expect(await read(dependencies("queued", false, false))).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
  expect(await read(dependencies(null, true, false))).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
  expect(await read(dependencies(null, false, false))).toEqual(ok(null));
});
