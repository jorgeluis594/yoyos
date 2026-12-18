import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { downloadReceiptFile, type DownloadReceiptFileDeps } from "@core/src/features/invoicing/application/download-receipt-file";
import { access, createWorld, provider, receiptId, registered } from "@core/src/features/invoicing/application/receipt-test-support";
import { issueReceipt } from "@core/src/features/invoicing/application/issue-receipt";
import { digestOf } from "@core/src/features/invoicing/application/receipt-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";

async function issued() {
  const world = createWorld();
  let xmlMode: "ok" | "fail" = "fail";
  await issueReceipt({ receiptId: receiptId(), orderId: "order-1" as OrderId, receiptKind: "consumer", buyer: {}, expectedDigest: digestOf(world.state.order) }, access, world.deps);
  // The legacy shape the file route serves: an issued receipt with the provider's links.
  const row = world.state.receipts.get(receiptId())!;
  world.state.receipts.set(receiptId(), { ...row, receipt: { ...row.receipt, status: "issued", issuedAt: world.clock.now, provider, taxAuthority: registered, xmlStoredAt: null, pdfSource: "provider" } as typeof row.receipt });
  const xmlCopies = new Map<string, string>();
  const calls: string[] = [];
  const deps: DownloadReceiptFileDeps = {
    countryOf: (country) => country === "PE" ? {} : null,
    findReceipt: world.deps.findReceipt,
    findReceiptXml: async (id) => ok(xmlCopies.get(id) ?? null),
    storeReceiptXml: async (receipt) => { calls.push("fetch-xml"); if (xmlMode === "fail") return err({ code: "XML_FETCH_FAILED", message: "down" }); xmlCopies.set(receipt.id, "<Invoice/>"); return ok(receipt); },
    fetchProviderFile: async (_company, link, options) => { calls.push(`pdf:${link}:${options.firstByteMs}`); return ok({ body: new Response("%PDF").body!, contentType: null }); },
    signalAfter: () => new AbortController().signal,
    limits: { xmlFetchTimeoutMs: 5000, pdfFirstByteTimeoutMs: 10_000, pdfIdleTimeoutMs: 15_000 },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  };
  return { world, deps, xmlCopies, calls, setXml: (mode: "ok" | "fail") => { xmlMode = mode; } };
}
const input = (file: "pdf" | "xml", receipt = receiptId()) => ({ orderId: "order-1" as OrderId, receiptId: receipt, file });

describe("downloadReceiptFile", () => {
  test("serves the stored XML without calling the provider", async () => {
    const { deps, xmlCopies, calls } = await issued();
    xmlCopies.set(receiptId(), "<Invoice>stored</Invoice>");
    expect(await downloadReceiptFile(input("xml"), access, deps)).toMatchObject({ success: true, data: { kind: "xml", filename: "B001-124.xml", body: "<Invoice>stored</Invoice>" } });
    expect(calls).toEqual([]);
  });
  test("fetches, stores and serves the XML when no copy exists", async () => {
    const { deps, setXml, calls } = await issued();
    setXml("ok");
    expect(await downloadReceiptFile(input("xml"), access, deps)).toMatchObject({ success: true, data: { kind: "xml", body: "<Invoice/>" } });
    expect(calls).toEqual(["fetch-xml"]);
  });
  test("answers FILE_UNAVAILABLE when the XML is missing and the provider fails", async () => {
    const { deps } = await issued();
    expect(await downloadReceiptFile(input("xml"), access, deps)).toMatchObject({ success: false, error: { code: "FILE_UNAVAILABLE" } });
  });
  test("answers FILE_UNAVAILABLE when the PDF link sends no byte within 10 seconds", async () => {
    const { deps, calls } = await issued();
    const hung: DownloadReceiptFileDeps = { ...deps, fetchProviderFile: async (company, link, options) => { calls.push(`first-byte:${options.firstByteMs}`);
      return err({ code: "FILE_UNAVAILABLE", message: "no byte", stage: "first_byte_timeout", providerStatusCode: null }); } };
    expect(await downloadReceiptFile(input("pdf"), access, hung)).toMatchObject({ success: false, error: { code: "FILE_UNAVAILABLE", stage: "first_byte_timeout" } });
    expect(calls).toEqual(["first-byte:10000"]);
  });
  test("streams the PDF from the stored link with the receipt's file name", async () => {
    const { deps } = await issued();
    expect(await downloadReceiptFile(input("pdf"), access, deps)).toMatchObject({ success: true, data: { kind: "pdf", filename: "B001-124.pdf", contentType: "application/pdf" } });
  });
  test("a receipt of another order, or an unknown one, is not found", async () => {
    const { deps } = await issued();
    expect(await downloadReceiptFile({ ...input("pdf"), orderId: "order-2" as OrderId }, access, deps)).toMatchObject({ success: false, error: { code: "RECEIPT_NOT_FOUND" } });
    expect(await downloadReceiptFile(input("pdf", receiptId("9")), access, deps)).toMatchObject({ success: false, error: { code: "RECEIPT_NOT_FOUND" } });
  });
});
