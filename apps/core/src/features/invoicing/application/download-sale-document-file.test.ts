import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { downloadSaleDocumentFile, type DownloadSaleDocumentFileDeps } from "@core/src/features/invoicing/application/download-sale-document-file";
import { access, createWorld, provider, saleDocumentId, registered } from "@core/src/features/invoicing/application/sale-document-test-support";
import { issueSaleDocument } from "@core/src/features/invoicing/application/issue-sale-document";
import { digestOf } from "@core/src/features/invoicing/application/sale-document-test-support";
import type { OrderId } from "@core/src/features/orders/domain/order";

async function issued(pdfSource: "own" | "provider" = "provider", status: "queued" | "issued" = "issued") {
  const world = createWorld();
  let xmlMode: "ok" | "fail" = "fail";
  await issueSaleDocument({ saleDocumentId: saleDocumentId(), orderId: "order-1" as OrderId, kind: "consumer", buyer: {}, expectedDigest: digestOf(world.state.order) }, access, world.deps);
  // The legacy shape the file route serves: an issued submission with the provider's links.
  const row = world.state.submissions.get(saleDocumentId())!;
  if (status === "issued") world.state.submissions.set(saleDocumentId(), { ...row, submission: { ...row.submission, document: { ...row.submission.document, pdfSource }, status: "issued", issuedAt: world.clock.now, provider, taxAuthority: registered, xmlStoredAt: null } as typeof row.submission });
  const drawn: Array<{ stamp: unknown; total: number }> = [];
  const xmlCopies = new Map<string, string>();
  const calls: string[] = [];
  const deps: DownloadSaleDocumentFileDeps = {
    countryOf: (country) => country === "PE" ? {} : null,
    findTaxSubmission: world.deps.findTaxSubmission,
    findTaxSubmissionXml: async (id) => ok(xmlCopies.get(id) ?? null),
    storeTaxSubmissionXml: async (submission) => { calls.push("fetch-xml"); if (xmlMode === "fail") return err({ code: "XML_FETCH_FAILED", message: "down" }); xmlCopies.set(submission.saleDocumentId, "<Invoice/>"); return ok(submission); },
    fetchProviderFile: async (_company, link, options) => { calls.push(`pdf:${link}:${options.firstByteMs}`); return ok({ body: new Response("%PDF").body!, contentType: null }); },
    drawSaleDocumentPdf: async ({ totals, stamp }) => { drawn.push({ stamp, total: totals.total.amount }); return ok(new TextEncoder().encode("%PDF-own")); },
    signalAfter: () => new AbortController().signal,
    limits: { xmlFetchTimeoutMs: 5000, pdfFirstByteTimeoutMs: 10_000, pdfIdleTimeoutMs: 15_000 },
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  };
  return { world, deps, xmlCopies, calls, drawn, setXml: (mode: "ok" | "fail") => { xmlMode = mode; } };
}
const input = (file: "pdf" | "xml", submission = saleDocumentId()) => ({ orderId: "order-1" as OrderId, saleDocumentId: submission, file });

describe("downloadSaleDocumentFile", () => {
  test("serves the stored XML without calling the provider", async () => {
    const { deps, xmlCopies, calls } = await issued();
    xmlCopies.set(saleDocumentId(), "<Invoice>stored</Invoice>");
    expect(await downloadSaleDocumentFile(input("xml"), access, deps)).toMatchObject({ success: true, data: { kind: "xml", filename: "B001-124.xml", body: "<Invoice>stored</Invoice>" } });
    expect(calls).toEqual([]);
  });
  test("fetches, stores and serves the XML when no copy exists", async () => {
    const { deps, setXml, calls } = await issued();
    setXml("ok");
    expect(await downloadSaleDocumentFile(input("xml"), access, deps)).toMatchObject({ success: true, data: { kind: "xml", body: "<Invoice/>" } });
    expect(calls).toEqual(["fetch-xml"]);
  });
  test("answers FILE_UNAVAILABLE when the XML is missing and the provider fails", async () => {
    const { deps } = await issued();
    expect(await downloadSaleDocumentFile(input("xml"), access, deps)).toMatchObject({ success: false, error: { code: "FILE_UNAVAILABLE" } });
  });
  test("answers FILE_UNAVAILABLE when the PDF link sends no byte within 10 seconds", async () => {
    const { deps, calls } = await issued();
    const hung: DownloadSaleDocumentFileDeps = { ...deps, fetchProviderFile: async (company, link, options) => { calls.push(`first-byte:${options.firstByteMs}`);
      return err({ code: "FILE_UNAVAILABLE", message: "no byte", stage: "first_byte_timeout", providerStatusCode: null }); } };
    expect(await downloadSaleDocumentFile(input("pdf"), access, hung)).toMatchObject({ success: false, error: { code: "FILE_UNAVAILABLE", stage: "first_byte_timeout" } });
    expect(calls).toEqual(["first-byte:10000"]);
  });
  test("streams the provider PDF of a submission issued before this change", async () => {
    const { deps, calls, drawn } = await issued("provider");
    expect(await downloadSaleDocumentFile(input("pdf"), access, deps)).toMatchObject({ success: true, data: { kind: "pdf" } });
    expect(calls).toEqual(["pdf:https://files.test/b001-124.pdf:10000"]);
    expect(drawn).toEqual([]);
  });
  test("streams the PDF from the stored link with the submission's file name", async () => {
    const { deps } = await issued();
    expect(await downloadSaleDocumentFile(input("pdf"), access, deps)).toMatchObject({ success: true, data: { kind: "pdf", filename: "B001-124.pdf", contentType: "application/pdf" } });
  });
  test("draws the own PDF of a queued submission without a stamp", async () => {
    const { deps, drawn, calls } = await issued("own", "queued");
    expect(await downloadSaleDocumentFile(input("pdf"), access, deps)).toMatchObject({ success: true, data: { kind: "pdf", filename: "B001-124.pdf", contentType: "application/pdf" } });
    expect(drawn).toEqual([{ stamp: null, total: 89 }]);
    expect(calls).toEqual([]);
  });
  test("draws the own PDF with the hash once the submission is issued", async () => {
    const { deps, drawn, calls } = await issued("own");
    expect(await downloadSaleDocumentFile(input("pdf"), access, deps)).toMatchObject({ success: true, data: { kind: "pdf" } });
    expect(drawn).toEqual([{ stamp: { hash: "abc=" }, total: 89 }]);
    expect(calls).toEqual([]);
  });
  test("answers PDF_RENDER_FAILED when the drawing fails", async () => {
    const { deps } = await issued("own", "queued");
    const failing: DownloadSaleDocumentFileDeps = { ...deps, drawSaleDocumentPdf: async () => err({ code: "PDF_RENDER_FAILED", message: "boom" }) };
    expect(await downloadSaleDocumentFile(input("pdf"), access, failing)).toMatchObject({ success: false, error: { code: "PDF_RENDER_FAILED" } });
  });
  test("a submission of another order, or an unknown one, is not found", async () => {
    const { deps } = await issued();
    expect(await downloadSaleDocumentFile({ ...input("pdf"), orderId: "order-2" as OrderId }, access, deps)).toMatchObject({ success: false, error: { code: "SALE_DOCUMENT_NOT_FOUND" } });
    expect(await downloadSaleDocumentFile(input("pdf", saleDocumentId("9")), access, deps)).toMatchObject({ success: false, error: { code: "SALE_DOCUMENT_NOT_FOUND" } });
  });
});
