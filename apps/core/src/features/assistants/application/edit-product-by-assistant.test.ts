import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import type { LinkImportOutcome, WriteFailure } from "@core/src/features/assistants/application/product-write-ports";
import { editProductByAssistant, type EditProductDependencies, type EditedProduct, type EditProductInput } from "@core/src/features/assistants/application/edit-product-by-assistant";
import type { AuditableProduct } from "@core/src/features/assistants/domain/write-diff-product";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  ...auditAccessData, scopes: ["products:read", "product_photos:read", "products:write"], lastUsedAt: null,
};
const now = new Date("2026-12-11T10:00:00.000Z");
const idOf = (n: number) => `0123abcd-0000-4000-8000-00000000000${n}`;
const productId = "0123abcd-0000-4000-8000-0000000000aa";

const product = (overrides: Partial<AuditableProduct> = {}): AuditableProduct => ({
  name: "Blusa lino", description: null, hidden: false, currency: "PEN", categories: ["Blusas"], photoIds: [idOf(1), idOf(2)],
  variants: [{ id: "v1", label: "Rojo / S", active: true, priceCents: 5990 }, { id: "v2", label: "Rojo / M", active: true, priceCents: 5990 }],
  ...overrides,
});
const edited = (after: AuditableProduct, hidLastOffered = false): EditedProduct => ({ before: product(), after, hidLastOffered });

function build(overrides: Partial<EditProductDependencies> = {}) {
  const importLinks = vi.fn(async (links: readonly PhotoLink[]): Promise<readonly LinkImportOutcome[]> => links.map((link, index) => ({
    kind: "imported" as const, link, image: { imageId: idOf(5 + index), url: `https://img.yoyos.lat/new${index}.jpg`, sourceUrl: link },
  })));
  const recordWrite = vi.fn(async () => ok(null));
  const editProduct = vi.fn(async (): Promise<Result<EditedProduct, never>> => ok(edited(product({ name: "Blusa de lino" }))));
  const log = { info: vi.fn(), error: vi.fn() };
  const deps: EditProductDependencies = {
    importLinks, recordWrite, editProduct: editProduct as EditProductDependencies["editProduct"],
    transaction: async (_company, work) => work(),
    readForEdit: async () => ok({ name: "Blusa lino", currency: "PEN", photos: [
      { imageId: idOf(1), url: "https://img.yoyos.lat/1.jpg", sourceUrl: "https://proveedor.pe/a.jpg" },
      { imageId: idOf(2), url: "https://img.yoyos.lat/2.jpg", sourceUrl: null },
    ] }),
    precheckEdit: async () => ok([]),
    readStorefront: async () => ok({ kind: "published" as const, customerBase: "https://tienda.yoyos.lat/productos/" }),
    clock: () => now, newId: () => "11111111-1111-4111-8111-111111111111", importDeadlineMs: 19_000, log,
    ...overrides,
  };
  return { deps, importLinks, recordWrite, editProduct, log };
}
const run = (input: Partial<EditProductInput>, deps: EditProductDependencies) => editProductByAssistant({ productId, ...input }, access, deps);

describe("editProductByAssistant", () => {
  test("edits, records one audit entry and answers before and after", async () => {
    const { deps, recordWrite, log } = build();
    const result = await run({ name: "Blusa de lino" }, deps);
    expect(result.success && result.data.changed).toBe(true);
    expect(recordWrite).toHaveBeenCalledTimes(1);
    const [entry] = recordWrite.mock.calls[0] as unknown as [{ operation: string; productId: string; changes: unknown; at: Date; photoSources: unknown; id: string }];
    expect(entry).toMatchObject({ operation: "edit_product", productId, at: now, photoSources: [], id: "11111111-1111-4111-8111-111111111111",
      changes: [{ field: "name", before: "Blusa lino", after: "Blusa de lino" }] });
    expect(log.info).toHaveBeenCalledWith("assistant_product_written", expect.objectContaining({ productId, changedFields: ["name"], photosAdded: 0, photosRemoved: 0 }));
  });

  test("answers no change and records no audit for a repeated edit", async () => {
    const { deps, recordWrite, log } = build({ editProduct: async () => ok(edited(product())) });
    const result = await run({ name: "Blusa lino" }, deps);
    expect(result.success && result.data.changed).toBe(false);
    expect(recordWrite).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith("assistant_product_write_unchanged", expect.objectContaining({ productId }));
  });

  test("refuses an unknown product before any download", async () => {
    const { deps, importLinks } = build({ readForEdit: async () => ok(null) });
    const result = await run({ photos: { mode: "append", entries: ["https://x.pe/n.jpg"] } }, deps);
    expect(!result.success && result.error.code).toBe("PRODUCT_NOT_FOUND");
    expect(importLinks).not.toHaveBeenCalled();
  });

  test("downloads only the links that are not a current photo and adds them with the audit sources", async () => {
    const { deps, importLinks, recordWrite, editProduct } = build({ editProduct: async () => ok(edited(product({ photoIds: [idOf(1), idOf(2), idOf(5)] }))) });
    const wrapped = vi.fn(deps.editProduct);
    const result = await run({ photos: { mode: "append", entries: ["https://proveedor.pe/a.jpg", "https://x.pe/n.jpg"] } }, { ...deps, editProduct: wrapped });
    expect(importLinks).toHaveBeenCalledWith(["https://x.pe/n.jpg"], new Date(now.getTime() + 19_000));
    expect(wrapped).toHaveBeenCalledWith(expect.objectContaining({ photos: { mode: "append", entries: [{ kind: "existing", imageId: idOf(1) }, { kind: "new", imageId: idOf(5) }] } }), "user-1");
    expect(editProduct).not.toHaveBeenCalled();
    const [entry] = recordWrite.mock.calls[0] as unknown as [{ photoSources: unknown }];
    expect(entry.photoSources).toEqual([{ imageId: idOf(5), link: "https://x.pe/n.jpg" }]);
    expect(result.success && result.data.photosAfter.map((photo) => photo.url)).toEqual(["https://img.yoyos.lat/1.jpg", "https://img.yoyos.lat/2.jpg", "https://img.yoyos.lat/new0.jpg"]);
  });

  test("a sized address of a photo the product has is that photo and downloads nothing", async () => {
    const { deps, importLinks } = build();
    const wrapped = vi.fn(deps.editProduct);
    await run({ photos: { mode: "replace", entries: [sizedPhotoUrl("https://img.yoyos.lat/2.jpg", "small"), sizedPhotoUrl("https://img.yoyos.lat/1.jpg", "large")] } }, { ...deps, editProduct: wrapped });
    expect(importLinks).not.toHaveBeenCalled();
    expect(wrapped).toHaveBeenCalledWith(expect.objectContaining({ photos: { mode: "replace", entries: [{ kind: "existing", imageId: idOf(2) }, { kind: "existing", imageId: idOf(1) }] } }), "user-1");
  });

  test("lists input issues and refused links together and writes nothing", async () => {
    const { deps, editProduct, log } = build({
      precheckEdit: async () => ok([{ reason: "UNKNOWN_CATEGORY" as const, category: "Zapatos", storeCategories: ["Blusas"] }]),
      importLinks: async (links) => links.map((link) => ({ kind: "refused" as const, link, reason: "not_image" as const })),
    });
    const result = await run({ categories: ["Zapatos"], photos: { mode: "replace", entries: [idOf(1), "https://x.pe/page", idOf(9)] } }, deps);
    expect(result).toEqual({ success: false, error: {
      code: "INVALID_INPUT", message: expect.any(String),
      issues: [{ reason: "PHOTO_NOT_FOUND", product: "Blusa lino" }, { reason: "UNKNOWN_CATEGORY", category: "Zapatos", storeCategories: ["Blusas"] }],
      photoProblems: [{ position: 2, link: "https://x.pe/page", reason: "not_image" }],
    } });
    expect(editProduct).not.toHaveBeenCalled();
    expect(log.info).toHaveBeenCalledWith("assistant_product_write_rejected", expect.objectContaining({ errorCode: "INVALID_INPUT", issueCount: 3, refusedLinks: 1, orphanedImages: 0 }));
  });

  test("counts the images stored by a refused edit", async () => {
    const { deps, log } = build({
      precheckEdit: async () => ok([{ reason: "TOO_LONG" as const, field: "name", limit: 200 }]),
    });
    await run({ name: "x", photos: { mode: "append", entries: ["https://x.pe/a.jpg", "https://x.pe/b.jpg"] } }, deps);
    expect(log.info).toHaveBeenCalledWith("assistant_product_write_rejected", expect.objectContaining({ orphanedImages: 2 }));
  });

  test("answers storage unavailable when an import failed in storage", async () => {
    const failure: WriteFailure = { code: "IMAGE_STORAGE_UNAVAILABLE", message: "down" };
    const { deps, editProduct, log } = build({ importLinks: async (links) => links.map((link) => ({ kind: "failed" as const, link, error: failure })) });
    const result = await run({ photos: { mode: "append", entries: ["https://x.pe/a.jpg"] } }, deps);
    expect(!result.success && result.error.code).toBe("IMAGE_STORAGE_UNAVAILABLE");
    expect(editProduct).not.toHaveBeenCalled();
    expect(log.error).toHaveBeenCalledWith("assistant_product_write_failed", expect.objectContaining({ connectionId: access.connectionId, stage: "import", errorCode: "IMAGE_STORAGE_UNAVAILABLE", orphanedImages: 0, durationMs: 0 }));
  });

  test("refuses the same link twice before downloading it twice", async () => {
    const { deps, importLinks } = build();
    const result = await run({ photos: { mode: "append", entries: ["https://x.pe/a.jpg", "https://x.pe/a.jpg"] } }, deps);
    expect(!result.success && result.error.code === "INVALID_INPUT" && result.error.photoProblems).toEqual([{ position: 2, link: "https://x.pe/a.jpg", reason: "repeated" }]);
    expect(importLinks).toHaveBeenCalledWith(["https://x.pe/a.jpg"], expect.any(Date));
  });

  test("passes the product's issues from the authoritative save through", async () => {
    const issue = { reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" as const, variant: "Rojo / L", salePrice: "S/ 20.00", volumePrice: "S/ 25.00" };
    const { deps, recordWrite } = build({ editProduct: async () => err({ code: "INVALID_INPUT" as const, message: "invalid", issues: [issue] }) });
    const result = await run({ price: "20" }, deps);
    expect(result).toEqual({ success: false, error: { code: "INVALID_INPUT", message: "invalid", issues: [issue], photoProblems: [] } });
    expect(recordWrite).not.toHaveBeenCalled();
  });

  test("a failing audit insert refuses the write", async () => {
    const failure: WriteFailure = { code: "PERSISTENCE_UNAVAILABLE", message: "audit" };
    const { deps } = build({ recordWrite: async () => err(failure) });
    const result = await run({ name: "Blusa de lino" }, deps);
    expect(result).toEqual({ success: false, error: failure });
  });

  test("passes the connection and the tool to the transaction", async () => {
    const transaction = vi.fn(async (_company: CompanyId, work: () => Promise<Result<unknown, never>>) => work());
    const { deps } = build({ transaction: transaction as unknown as EditProductDependencies["transaction"] });
    await run({ name: "Blusa de lino" }, deps);
    expect(transaction).toHaveBeenCalledWith(access.companyId, expect.any(Function), { connectionId: access.connectionId, tool: "editar_producto" });
  });

  test("answers without the storefront when its read fails", async () => {
    const { deps } = build({ readStorefront: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "x" }) });
    const result = await run({ name: "Blusa de lino" }, deps);
    expect(result.success && result.data.storefront).toBeNull();
  });

  test("sends catalog presence and the raw price through to the product", async () => {
    const { deps } = build();
    const wrapped = vi.fn(deps.editProduct);
    await run({ price: "64.90", inCatalog: false }, { ...deps, editProduct: wrapped });
    expect(wrapped).toHaveBeenCalledWith({ productId, productName: "Blusa lino", currency: "PEN", price: "64.90", hidden: true }, "user-1");
  });

  test("logs the read failure with connection, no orphans and duration", async () => {
    const { deps, log } = build({ readForEdit: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "x" }) });
    const result = await run({ name: "x" }, deps);
    expect(!result.success && result.error.code).toBe("PERSISTENCE_UNAVAILABLE");
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith("assistant_product_write_failed", expect.objectContaining({ connectionId: access.connectionId, tool: "editar_producto", stage: "transaction", orphanedImages: 0, durationMs: 0 }));
  });

  test("logs a precheck persistence failure with the images already stored", async () => {
    const { deps, log } = build({ precheckEdit: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "x" }) });
    await run({ photos: { mode: "append", entries: ["https://x.pe/a.jpg", "https://x.pe/b.jpg"] } }, deps);
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith("assistant_product_write_failed", expect.objectContaining({ stage: "transaction", errorCode: "PERSISTENCE_UNAVAILABLE", orphanedImages: 2 }));
  });

  test("logs an edit persistence failure once with its cause and orphaned images", async () => {
    const { deps, log } = build({ editProduct: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "x", errorCode: "IMAGE_NOT_FOUND" }) });
    const result = await run({ photos: { mode: "append", entries: ["https://x.pe/a.jpg"] } }, deps);
    expect(result).toEqual({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "x" } });
    expect(log.error).toHaveBeenCalledTimes(1);
    expect(log.error).toHaveBeenCalledWith("assistant_product_write_failed", expect.objectContaining({ connectionId: access.connectionId, stage: "transaction", errorCode: "IMAGE_NOT_FOUND", orphanedImages: 1, durationMs: 0 }));
  });

  test("does not log a failed audit insert again", async () => {
    const { deps, log } = build({ recordWrite: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "audit" }) });
    await run({ name: "Blusa de lino" }, deps);
    expect(log.error).not.toHaveBeenCalled();
  });
});
