import * as Network from "expo-network";
import { err, ok } from "@shared/functional";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { createStockApi } from "./stock-api";

jest.mock("expo-network", () => ({ getNetworkStateAsync: jest.fn() }));

const variantId = "00000000-0000-4000-8000-000000000002";
const adjustment = { id: "00000000-0000-4000-8000-0000000000aa", lines: [{ variantId, quantity: -5 }], note: null };
const httpError = (status: number, body: unknown): TransportError => ({ code: status >= 500 ? "SERVER_ERROR" : "API_ERROR", message: "failed", http: { status, body } });

beforeEach(() => { (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({ isConnected: true }); });

test("the stock api rejects a response that does not match the contract", async () => {
  const api = createStockApi(async () => ok({ items: [{ id: "not-a-uuid" }] }));
  const listed = await api.listMovements({ page: 1 });
  expect(listed.success).toBe(false);
  const searched = await api.searchVariants("polo");
  expect(searched.success).toBe(false);
  expect(await createStockApi(async () => ok({ movements: "none" })).recordAdjustment(adjustment)).toEqual({ status: "in_doubt" });
});

test("a saved adjustment answers how many variants it updated", async () => {
  const api = createStockApi(async () => ok({ id: adjustment.id, movements: [{ variantId, quantity: -5, resultingStock: 3 }] }));
  expect(await api.recordAdjustment(adjustment)).toEqual({ status: "saved", variants: 1 });
});

test("offline before sending is not sent and never reaches the transport", async () => {
  (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({ isConnected: false });
  const request = jest.fn();
  expect(await createStockApi(request).recordAdjustment(adjustment)).toEqual({ status: "not_sent" });
  expect(request).not.toHaveBeenCalled();
});

test("a connection lost after sending is in doubt", async () => {
  const api = createStockApi(async () => err({ code: "NETWORK_ERROR", message: "lost" }));
  expect(await api.recordAdjustment(adjustment)).toEqual({ status: "in_doubt" });
});

test("core's definite answers map to saved before, already saved, rejected and not sent", async () => {
  const answer = (status: number, body: unknown) => createStockApi(async () => err(httpError(status, body))).recordAdjustment(adjustment);
  expect(await answer(409, { code: "ADJUSTMENT_ALREADY_RECORDED", error: "x" })).toEqual({ status: "already_saved" });
  expect(await answer(422, { code: "INSUFFICIENT_STOCK", error: "x", lines: [{ variantId, reason: "INSUFFICIENT_STOCK", available: 3 }] }))
    .toEqual({ status: "rejected", reason: "insufficient_stock", lines: [{ variantId, available: 3 }] });
  expect(await answer(422, { code: "VARIANT_NOT_FOUND", error: "x", lines: [{ variantId, reason: "x" }] })).toEqual({ status: "rejected", reason: "variant_not_found", lines: [{ variantId }] });
  expect(await answer(503, { code: "SERVICE_UNAVAILABLE", error: "x" })).toEqual({ status: "not_sent" });
  expect(await answer(500, { code: "INTERNAL_ERROR", error: "x" })).toEqual({ status: "in_doubt" });
  expect(await answer(502, "<html>")).toEqual({ status: "in_doubt" });
});

test("every retry sends the same body and id", async () => {
  const request = jest.fn().mockResolvedValue(err({ code: "NETWORK_ERROR", message: "lost" }));
  const api = createStockApi(request);
  await api.recordAdjustment(adjustment);
  await api.recordAdjustment(adjustment);
  expect(request.mock.calls[0][1].body).toBe(request.mock.calls[1][1].body);
  expect(JSON.parse(request.mock.calls[0][1].body).id).toBe(adjustment.id);
});

test("the history query carries the variant, the type and the page", async () => {
  const request = jest.fn().mockResolvedValue(err({ code: "NETWORK_ERROR", message: "lost" }));
  await createStockApi(request).listMovements({ variantId, kind: "adjustment", page: 2 });
  expect(request).toHaveBeenCalledWith(`/api/stock/movements?page=2&variantId=${variantId}&kind=adjustment`);
});

test("a refusal by role or access is not in doubt", async () => {
  const answer = (code: TransportError["code"], status: number) => createStockApi(async () => err({ code, message: "Refused", http: { status, body: { code, error: "Refused" } } })).recordAdjustment(adjustment);
  for (const code of ["PERMISSION_DENIED", "ACCESS_DEACTIVATED", "FEATURE_OFF"] as const) expect(await answer(code, 403)).toEqual({ status: "refused" });
  expect(await answer("API_ERROR", 403)).toEqual({ status: "in_doubt" });
});

test("a refused warehouse is a definite answer, when adjusting and when reading the history", async () => {
  const lost = createStockApi(async () => err(httpError(409, { code: "WAREHOUSE_NOT_ALLOWED", error: "no" })));
  expect(await lost.recordAdjustment(adjustment)).toEqual({ status: "rejected", reason: "warehouse_lost", lines: [] });
  const history = await lost.listMovements({ page: 1, warehouseId: variantId });
  expect(history).toMatchObject({ success: false, error: { code: "WAREHOUSE_NOT_ALLOWED" } });
  const required = createStockApi(async () => err(httpError(400, { code: "WAREHOUSE_REQUIRED", error: "no" })));
  expect(await required.recordAdjustment(adjustment)).toEqual({ status: "rejected", reason: "warehouse_required", lines: [] });
});
