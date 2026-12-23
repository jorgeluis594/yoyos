import { beforeEach, expect, test, vi } from "vitest";

// INVOICING_ENABLED is off: the same wiring the app builds in a deployment that has not turned invoicing on.
vi.mock("@core/src/features/invoicing/infrastructure/invoicing-env", async (importOriginal) => ({ ...await importOriginal<object>(), invoicingEnabled: false }));
const { findOrderDocumentsCard, findFiscalProfile } = vi.hoisted(() => ({ findOrderDocumentsCard: vi.fn(), findFiscalProfile: vi.fn() }));
vi.mock("@core/src/features/invoicing/infrastructure/sale-document-repository", async (importOriginal) => ({
  ...await importOriginal<{ saleDocumentRepository: object }>(), saleDocumentRepository: { ...(await importOriginal<{ saleDocumentRepository: object }>()).saleDocumentRepository, findOrderDocumentsCard } }));
vi.mock("@core/src/features/invoicing/infrastructure/fiscal-profile-repository", async (importOriginal) => ({ ...await importOriginal<object>(), findFiscalProfile }));

import { loader as layoutLoader } from "@core/app/routes/private-layout";
import { loader as settingsLoader, action as settingsAction } from "@core/app/routes/invoicing-settings";
import { loader as saleDocumentLoader, action as saleDocumentAction } from "@core/app/routes/order-sale-documents";
import { action as checkAction } from "@core/app/routes/order-sale-documents-check";
import { action as salesNoteAction } from "@core/app/routes/order-sales-note";
import { loader as fileLoader } from "@core/app/routes/order-sale-documents-file";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { scheduledJobs } from "@core/src/composition/scheduled-jobs";
import { ok } from "@shared/functional";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const orderId = "7bf00000-0000-4000-8000-000000000002";
const saleDocumentId = "7bf00000-0000-4000-8000-000000000003";
// A company in Peru: the case that works when invoicing is on.
const context = { get: () => ({ company: { id: "company-1", name: "Kira", country: "PE" }, user: { id: "seller-1", name: "Ana" }, permissions: permissionsOf("admin"), features: [] }) } as never;
const json = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => { findOrderDocumentsCard.mockReset(); findFiscalProfile.mockReset(); });

test("the navigation shows no invoicing entry to a company in Peru", () => {
  expect(layoutLoader({ context, request: new Request("http://localhost/es-PE/dashboard") } as never)).toMatchObject({ invoicing: false });
});

test("the settings route is not found, to read and to save", async () => {
  await expect(settingsLoader({ context } as never)).rejects.toMatchObject({ status: 404 });
  await expect(settingsAction({ context, request: json({}) } as never)).rejects.toMatchObject({ status: 404 });
  expect(findFiscalProfile).not.toHaveBeenCalled();
});

test("the order view gets no card and reads no profile or tax document for it", async () => {
  const card = await saleDocuments.readOrderSaleDocuments({ companyId: "company-1", userId: "seller-1", country: "PE" }, { id: orderId } as never);
  expect(card).toEqual(ok({ kind: "unavailable" }));
  expect(findOrderDocumentsCard).not.toHaveBeenCalled();
  expect(findFiscalProfile).not.toHaveBeenCalled();
});

test("the tax document routes answer not found: preview, issue, check now and files", async () => {
  const params = { orderId, saleDocumentId, file: "pdf" };
  // The card refresh answers «unavailable», as for a company outside Peru; everything that acts answers not found.
  expect(await (await saleDocumentLoader({ context, params } as never)).json()).toEqual({ kind: "unavailable" });
  const answers = [
    await saleDocumentAction({ context, params, request: json({ intent: "preview", kind: "consumer" }) } as never),
    await saleDocumentAction({ context, params, request: json({ intent: "issue", saleDocumentId, kind: "consumer", buyer: {}, expectedDigest: "x" }) } as never),
    await checkAction({ context, params, request: json({ saleDocumentId }), signal: new AbortController().signal } as never),
    await salesNoteAction({ context, params, request: json({ intent: "preview" }) } as never),
    await salesNoteAction({ context, params, request: json({ intent: "issue", documentId: saleDocumentId, customerName: "", expectedDigest: "x" }) } as never),
  ];
  for (const answer of answers) expect(answer.status).toBe(404);
  expect(await answers[1]!.json()).toMatchObject({ error: { code: "INVOICING_UNAVAILABLE" } });
  await expect(fileLoader({ context, params } as never)).rejects.toMatchObject({ status: 404 });
  expect(findOrderDocumentsCard).not.toHaveBeenCalled();
});

test("the worker does not register the tax document checks schedule", () => {
  const noKeys = { reader: { listBlockedKeys: async () => ok([] as readonly string[]) }, handlerIds: [] };
  expect(scheduledJobs(7, noKeys, async () => ok(undefined)).map((job) => job.name)).not.toContain("check-tax-submissions");
  expect(scheduledJobs(7, noKeys, async () => ok(undefined), undefined, undefined, true).map((job) => job.name)).toContain("check-tax-submissions");
});
