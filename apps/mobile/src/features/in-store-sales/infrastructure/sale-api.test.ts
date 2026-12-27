import { err, ok } from "@shared/functional";
import { createSaleApi, requestTimeoutMs } from "./sale-api";

const request = jest.fn();
const api = createSaleApi(request);
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
beforeEach(() => request.mockReset());

test("a part of the catalog is asked by branch, category, text and where the last one ended", async () => {
  request.mockResolvedValue(ok({ products: [], next: null, categories: null }));
  await api.catalog({ branchId: id(1), text: "polo m", category: id(2), after: id(3) });
  expect(request.mock.calls[0][0]).toBe(`/api/in-store-sales/catalog?text=polo+m&category=${id(2)}&after=${id(3)}&branchId=${id(1)}`);
});

test("the units of more than 200 variants are read in two requests", async () => {
  request.mockImplementation(async (path: string) => ok({ lines: new URL(path, "http://core").searchParams.get("ids")!.split(",").map((variantId) => ({ variantId, available: 1 })) }));
  const result = await api.stock(null, Array.from({ length: 201 }, (_, index) => id(index + 1)));
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.success && result.data).toHaveLength(201);
});

test("a refused branch is told apart from a read that failed", async () => {
  request.mockResolvedValue(err({ code: "API_ERROR", message: "Refused", http: { status: 409, body: { code: "BRANCH_NOT_ALLOWED", error: "Refused" } } }));
  expect(await api.options(id(1))).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
  request.mockResolvedValue(err({ code: "NETWORK_ERROR", message: "No network" }));
  expect(await api.options(null)).toMatchObject({ success: false, error: { code: "UNAVAILABLE" } });
});

test("the methods are asked with the cards and keep what the sale needs", async () => {
  request.mockResolvedValue(ok({ limit: 20, methods: [{ id: id(1), version: 1, name: "Tarjeta", kind: "card" }] }));
  expect(await api.methods()).toEqual(ok([{ id: id(1), name: "Tarjeta", kind: "card" }]));
  expect(request.mock.calls[0][0]).toBe("/api/company/payment-methods?include=card");
});

test("a read without an answer is given up after the time limit", async () => {
  jest.useFakeTimers();
  request.mockImplementation((_path: string, init: RequestInit) => new Promise((resolve) =>
    init.signal!.addEventListener("abort", () => resolve(err({ code: "NETWORK_ERROR", message: "Aborted" })))));
  const reading = api.options(null);
  jest.advanceTimersByTime(requestTimeoutMs);
  expect(await reading).toMatchObject({ success: false });
  jest.useRealTimers();
});
