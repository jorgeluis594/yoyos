// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { chargeRequest, findCodeRequest, readSaleRequest, searchVariantsRequest, voucherApi } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { ticketUrl } from "@core/src/features/in-store-sales/presentation/print-ticket";
import type { ChargeRequest } from "@core/src/features/in-store-sales/presentation/schemas";

afterEach(() => vi.unstubAllGlobals());

test("every request of the sale goes under the page's locale", async () => {
  const fetchStub = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetchStub);
  window.history.replaceState(null, "", "/pt-BR/in-store-sale");

  await chargeRequest({} as ChargeRequest);
  await readSaleRequest("order");
  await searchVariantsRequest("polo", new AbortController().signal);
  await findCodeRequest("7501");

  expect(fetchStub.mock.calls.map((call) => String((call as unknown[])[0]))).toEqual([
    "/pt-BR/in-store-sale/charge", "/pt-BR/in-store-sale/sales/order",
    "/pt-BR/in-store-sale/variants?text=polo", "/pt-BR/in-store-sale/variants?code=7501",
  ]);
});

test("the voucher and the ticket go under the page's locale", async () => {
  const fetchStub = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetchStub);
  window.history.replaceState(null, "", "/pt-BR/in-store-sale");

  await voucherApi("order", "document", { kind: "sales_note" }, "").preview();
  await voucherApi("order", "document", { kind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" } }, "").preview();

  expect(fetchStub.mock.calls.map((call) => String((call as unknown[])[0]))).toEqual(["/pt-BR/orders/order/sales-note", "/pt-BR/orders/order/sale-documents"]);
  expect(ticketUrl("order")).toBe("/pt-BR/orders/order/ticket");
});
