import { createOrderTaxDocumentApi } from "@mobile/features/orders/infrastructure/order-tax-document-api";

const body = { version: 1, document: null, send: null, notIssued: null, preparing: true };

test("the document is read from its order and an unexpected answer is refused", async () => {
  const request = jest.fn().mockResolvedValueOnce({ success: true, data: body }).mockResolvedValueOnce({ success: true, data: { ...body, version: 2 } });
  const api = createOrderTaxDocumentApi(request);
  await expect(api.read("order-1")).resolves.toEqual({ success: true, data: body });
  expect(request).toHaveBeenCalledWith("/api/orders/order-1/tax-document");
  await expect(api.read("order-1")).resolves.toMatchObject({ success: false, error: { code: "INVALID_RESPONSE" } });
});

test("handing over posts to the order", async () => {
  const request = jest.fn().mockResolvedValue({ success: true, data: null });
  await expect(createOrderTaxDocumentApi(request).markHandedOver("order-1")).resolves.toEqual({ success: true, data: null });
  expect(request).toHaveBeenCalledWith("/api/orders/order-1/tax-document/handed-over", { method: "POST" });
});
