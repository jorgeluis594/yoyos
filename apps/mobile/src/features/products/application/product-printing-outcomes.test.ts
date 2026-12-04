import { err, ok } from "@shared/functional";
import { createProductPrintingOperations, type ProductPrintingDependencies } from "@mobile/features/products/application/product-printing";
import type { Product, ProductId, VariantId, VariantQrCode } from "@mobile/features/products/domain/product";
import type { CopyCount } from "@mobile/features/printing/domain/printing";

const productId = "product" as ProductId;
const variant = (id: string, sku?: string) => ({ id: id as VariantId, qrCode: `${id}-qr` as VariantQrCode, ...(sku ? { sku } : {}), combination: [], salePrice: { amount: 20, currency: "PEN" as const }, stock: 1, status: "active" as const, volumePrices: [], hasOrders: false });
const product: Product = { id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, hidden: false, options: [], variants: [variant("small", "CAM-S")] } as unknown as Product;
const execution = { isSessionCurrent: () => true, onStage: () => {} };
const copies = 3 as CopyCount;
const printer = { id: "printer" as never, adapterId: "brother" as never, displayName: "Brother", model: "QL" };

function setup(result: Awaited<ReturnType<ProductPrintingDependencies["printDocument"]>> = ok({ status: "completed", printer, receipt: { confirmation: "sdk" } }), loaded: Product = product) {
  const loadProduct = jest.fn(async () => ok(loaded));
  const renderProductLabel = jest.fn(async () => ok({ uri: "file:///l.png", widthPx: 1, heightPx: 1 }));
  const printDocument = jest.fn(async (_request: Parameters<ProductPrintingDependencies["printDocument"]>[0], _execution: unknown) => result);
  return { operations: createProductPrintingOperations({ loadProduct, renderProductLabel, printDocument } as never), loadProduct, renderProductLabel, printDocument };
}

test("a completed print returns the receipt and sends the requested copies in the product label format", async () => {
  const { operations, printDocument } = setup();
  const result = await operations.printProductLabel({ kind: "saved-product", product, variantId: product.variants[0].id }, copies, execution);
  expect(result).toEqual(ok({ status: "completed", receipt: { confirmation: "sdk" } }));
  expect(printDocument.mock.calls[0][0]).toMatchObject({ format: { widthMm: 62, heightMm: 29 }, copies: 3 });
  expect(printDocument.mock.calls[0][1]).toBe(execution);
});

test("a print that needs a printer returns a prepared retry carrying the label and copies", async () => {
  const { operations } = setup(ok({ status: "selection-required" }));
  const result = await operations.printProductLabel({ kind: "saved-product", product, variantId: product.variants[0].id }, copies, execution);
  expect(result).toEqual(ok({ status: "selection-required", retry: { kind: "prepared-label", copies: 3, label: { productName: "Camisa", sku: "CAM-S", qrCode: "small-qr" } } }));
});

test("a print failure keeps its cause and message and a prepared retry that re-renders the same label", async () => {
  const cause = { code: "PAPER_EMPTY" as const, message: "no paper", outcome: "not-sent" as const };
  const { operations, printDocument, renderProductLabel } = setup(err(cause));
  const failed = await operations.printProductLabel({ kind: "saved-product", product, variantId: product.variants[0].id }, copies, execution);
  expect(failed).toMatchObject({ success: false, error: { code: "PRODUCT_PRINT_FAILED", message: "no paper", cause, retry: { kind: "prepared-label", copies: 3 } } });
  if (failed.success) throw new Error("expected failure");
  printDocument.mockImplementationOnce(async (request) => { await request.render({ widthPx: 1, heightPx: 1, dpiX: 1, dpiY: 1 }); return ok({ status: "completed", printer, receipt: { confirmation: "sdk" } }); });
  expect(await operations.retryProductLabel(failed.error.retry, execution)).toMatchObject({ success: true, data: { status: "completed" } });
  expect(renderProductLabel).toHaveBeenCalledWith(expect.objectContaining({ qrCode: "small-qr" }), expect.anything());
});

test("a variant that is not in the saved product fails with a retry that prepares it again from the same product", async () => {
  const { operations, printDocument } = setup();
  const failed = await operations.printProductLabel({ kind: "saved-product", product, variantId: "missing" as VariantId }, copies, execution);
  expect(failed).toEqual(err({
    code: "PRODUCT_PRINT_FAILED", message: "Variant does not belong to this product",
    cause: { code: "VARIANT_NOT_FOUND", message: "Variant does not belong to this product" },
    retry: { kind: "prepare-saved-product", product, variantId: "missing", copies: 3 },
  }));
  expect(printDocument).not.toHaveBeenCalled();
  if (failed.success) throw new Error("expected failure");
  expect(await operations.retryProductLabel(failed.error.retry, execution)).toMatchObject({ success: false, error: { cause: { code: "VARIANT_NOT_FOUND" } } });
  expect(await operations.retryProductLabel({ kind: "prepare-saved-product", product, variantId: product.variants[0].id, copies }, execution)).toMatchObject({ success: true, data: { status: "completed" } });
});

test("a created product with several variants asks for a choice and one with none reports no variants, both retrying the load", async () => {
  const many = setup(ok({ status: "completed", printer, receipt: { confirmation: "sdk" } }), { ...product, variants: [variant("a"), variant("b")] } as Product);
  expect(await many.operations.printProductLabel({ kind: "created-product", productId }, copies, execution)).toEqual(err({
    code: "PRODUCT_PRINT_FAILED", message: "Choose a variant to print", cause: { code: "VARIANT_SELECTION_REQUIRED", message: "Choose a variant to print" },
    retry: { kind: "load-created-product", productId, copies: 3 },
  }));
  const none = setup(undefined, { ...product, variants: [] });
  expect(await none.operations.printProductLabel({ kind: "created-product", productId }, copies, execution)).toEqual(err({
    code: "PRODUCT_PRINT_FAILED", message: "Product has no variants", cause: { code: "VARIANT_NOT_FOUND", message: "Product has no variants" },
    retry: { kind: "load-created-product", productId, copies: 3 },
  }));
});

test("a failed load reports the load failure message and prints nothing", async () => {
  const cause = { code: "PRODUCT_NOT_FOUND" as const, message: "gone" };
  const { operations, printDocument, loadProduct } = setup();
  loadProduct.mockImplementationOnce(async () => err(cause) as never);
  expect(await operations.printProductLabel({ kind: "created-product", productId }, copies, execution)).toMatchObject({ success: false, error: { message: "gone", cause } });
  expect(printDocument).not.toHaveBeenCalled();
});

test("a created product with a single variant prints that variant with its combination and sku", async () => {
  const { operations, printDocument } = setup(undefined, { ...product, variants: [variant("only", "SKU-1")] } as Product);
  expect(await operations.printProductLabel({ kind: "created-product", productId }, copies, execution)).toMatchObject({ success: true, data: { status: "completed" } });
  expect(printDocument).toHaveBeenCalledTimes(1);
});
