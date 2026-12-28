import { err, ok } from "@shared/functional";
import { createProductPrintingOperations } from "@mobile/features/products/application/product-printing";
import type { ChoosePrinter, GetProductError, ProductPrintingDependencies } from "@mobile/features/products/application/product-printing";
import type { Result } from "@shared/result";
import type { Product, ProductId, VariantId, VariantQrCode } from "@mobile/features/products/domain/product";
import type { CopyCount, PrinterSelection } from "@mobile/features/printing/domain/printing";

const productId = "product" as ProductId;
const product: Product = { id: productId, name: "Camisa", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [], options: [], variants: [
  { id: "small" as VariantId, qrCode: "small-qr" as VariantQrCode, sku: "CAM-S", combination: [], salePrice: { amount: 20, currency: "PEN" }, stock: 1, status: "active", volumePrices: [], hasOrders: false, photoId: null },
] };
const execution = { isSessionCurrent: () => true, onStage: () => {} };
const copies = 2 as CopyCount;
const phone: PrinterSelection = { printer: { id: "printer" as never, adapterId: "brother" as never, displayName: "Brother", model: "QL-810W" }, locator: "l" as never };

function setup(saved: Product = product) {
  const loadProduct = jest.fn(async (): Promise<Result<Product, GetProductError>> => ok(saved));
  const renderProductLabel = jest.fn(async () => ok({ uri: "file:///label.png", widthPx: 696, heightPx: 271 }));
  const printDocument = jest.fn(async (_target: Parameters<ProductPrintingDependencies["printDocument"]>[0], request: Parameters<ProductPrintingDependencies["printDocument"]>[1]): ReturnType<ProductPrintingDependencies["printDocument"]> => {
    await request.render({ widthPx: 696, heightPx: 271, dpiX: 300, dpiY: 300 }, { widthMm: 62, heightMm: 29 });
    return ok({ status: "completed", printer: phone.printer, receipt: { confirmation: "sdk" } });
  });
  const choosePrinter = jest.fn(async (): ReturnType<ChoosePrinter> => ok({ source: "phone", selection: phone }));
  return { operations: createProductPrintingOperations({ loadProduct, renderProductLabel, printDocument }), loadProduct, renderProductLabel, choosePrinter, printDocument };
}

test("loads a newly created product and prints its persisted variant QR", async () => {
  const { operations, loadProduct, renderProductLabel, choosePrinter } = setup();
  expect(await operations.printProductLabel({ kind: "created-product", productId }, copies, execution, choosePrinter)).toMatchObject({ success: true, data: { status: "completed" } });
  expect(loadProduct).toHaveBeenCalledWith(productId);
  expect(renderProductLabel).toHaveBeenCalledWith({ productName: "Camisa", sku: "CAM-S", qrCode: "small-qr" }, expect.anything());
});

test("a failed post-create load retries the same ID without creating another product", async () => {
  const { operations, loadProduct, choosePrinter } = setup();
  loadProduct.mockImplementationOnce(async () => err({ code: "NETWORK_ERROR" as const, message: "Offline" }));
  const failed = await operations.printProductLabel({ kind: "created-product", productId }, copies, execution, choosePrinter);
  expect(failed).toMatchObject({ success: false, error: { cause: { code: "NETWORK_ERROR" }, retry: { kind: "load-created-product", productId, copies: 2 } } });
  if (failed.success) throw new Error("Expected a failed load");
  expect(await operations.retryProductLabel(failed.error.retry, execution, choosePrinter)).toMatchObject({ success: true, data: { status: "completed" } });
  expect(loadProduct).toHaveBeenCalledTimes(2);
});

test("a prepared retry keeps saved content when the product changes", async () => {
  const { operations, renderProductLabel, loadProduct, choosePrinter, printDocument } = setup();
  choosePrinter.mockResolvedValueOnce(ok(null));
  const first = await operations.printProductLabel({ kind: "saved-product", product, variantId: product.variants[0].id }, copies, execution, choosePrinter);
  expect(first).toMatchObject({ success: true, data: { status: "selection-required" } });
  if (!first.success || first.data.status !== "selection-required") throw new Error("Expected printer selection");
  expect(printDocument).not.toHaveBeenCalled();
  await operations.retryProductLabel(first.data.retry, execution, choosePrinter);
  expect(printDocument).toHaveBeenCalledWith({ source: "phone", selection: phone }, expect.anything(), execution);
  expect(loadProduct).not.toHaveBeenCalled();
  expect(renderProductLabel).toHaveBeenCalledWith({ productName: "Camisa", sku: "CAM-S", qrCode: "small-qr" }, expect.anything());
});

test("does not implicitly choose a variant on a multivariant created product", async () => {
  const { operations, printDocument, choosePrinter } = setup({ ...product, variants: [...product.variants, { ...product.variants[0], id: "large" as VariantId, qrCode: "large-qr" as VariantQrCode }] });
  expect(await operations.printProductLabel({ kind: "created-product", productId }, copies, execution, choosePrinter)).toMatchObject({ success: false, error: { cause: { code: "VARIANT_SELECTION_REQUIRED" } } });
  expect(printDocument).not.toHaveBeenCalled();
});

test("a printer preference that cannot be read fails the label with nothing sent", async () => {
  const { operations, choosePrinter, printDocument } = setup();
  choosePrinter.mockResolvedValueOnce(err({ code: "PREFERENCE_READ_FAILED" as const, message: "x" }));
  expect(await operations.printProductLabel({ kind: "saved-product", product, variantId: product.variants[0].id }, copies, execution, choosePrinter))
    .toMatchObject({ success: false, error: { cause: { code: "PREFERENCE_READ_FAILED", outcome: "not-sent" } } });
  expect(printDocument).not.toHaveBeenCalled();
});

test("a failed label says whose printer it was for, and none when the store's could not be read", async () => {
  const { operations, choosePrinter, printDocument } = setup();
  const source = { kind: "saved-product", product, variantId: product.variants[0].id } as const;
  printDocument.mockResolvedValueOnce(err({ code: "PAPER_EMPTY" as const, message: "x", outcome: "not-sent" as const }));
  choosePrinter.mockResolvedValueOnce(ok({ source: "store", branchId: null, selection: phone }));
  expect(await operations.printProductLabel(source, copies, execution, choosePrinter)).toMatchObject({ success: false, error: { printerSource: "store" } });
  choosePrinter.mockResolvedValueOnce(err({ code: "STORE_PRINTER_UNREADABLE" as const, message: "x" }));
  expect(await operations.printProductLabel(source, copies, execution, choosePrinter))
    .toMatchObject({ success: false, error: { printerSource: null, cause: { code: "STORE_PRINTER_UNREADABLE", outcome: "not-sent" } } });
});
