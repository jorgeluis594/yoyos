// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { chargeRequest, findCodeRequest, readSaleRequest, verifySale, searchVariantsRequest, voucherApi } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { printTicketMutation, ticketUrl } from "@core/src/features/in-store-sales/presentation/print-ticket";
import { privateFetch } from "@core/app/lib/private-fetch";
import { createQueryClient } from "@core/app/lib/query-client";
import { issueSaleDocumentMutation, issueSalesNoteMutation } from "@core/src/features/invoicing/client-composition";
import type { ChargeRequest } from "@core/src/features/in-store-sales/presentation/schemas";

vi.mock("@core/app/lib/private-fetch", async (original) => {
  const actual = await original<typeof import("@core/app/lib/private-fetch")>();
  return { ...actual, privateFetch: vi.fn(actual.privateFetch) };
});

afterEach(() => vi.unstubAllGlobals());

const voucherRequests = { queryClient: createQueryClient(), issueDocument: issueSaleDocumentMutation.mutationFn, issueNote: issueSalesNoteMutation.mutationFn };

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

  await voucherApi(voucherRequests, "order", "document", { kind: "sales_note" }, "").preview().catch(() => {});
  await voucherApi(voucherRequests, "order", "document", { kind: "consumer", buyer: { documentType: "national_id", documentNumber: "", name: "" } }, "").preview().catch(() => {});

  expect(fetchStub.mock.calls.map((call) => String((call as unknown[])[0]))).toEqual(["/pt-BR/orders/order/sales-note", "/pt-BR/orders/order/sale-documents"]);
  await printTicketMutation.mutationFn("order").catch(() => {});
  expect(fetchStub.mock.calls.at(-1)).toContain("/pt-BR/orders/order/ticket");
  expect(ticketUrl("order")).toBe("/pt-BR/orders/order/ticket");
});

test("the sale's requests go through privateFetch", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
  window.history.replaceState(null, "", "/es-PE/in-store-sale");
  vi.mocked(privateFetch).mockClear();
  await chargeRequest({} as ChargeRequest);
  await readSaleRequest("order");
  await searchVariantsRequest("polo", new AbortController().signal);
  await findCodeRequest("7501");
  expect(privateFetch).toHaveBeenCalledTimes(4);
});

test("an expired session refuses the charge instead of leaving it in doubt, and verifying does not wait", async () => {
  const signedOut = () => Object.defineProperties(new Response("<html>"), { redirected: { value: true }, url: { value: "http://localhost/es-PE/login" } });
  vi.stubGlobal("fetch", vi.fn(async () => signedOut()));
  window.history.replaceState(null, "", "/es-PE/in-store-sale");
  expect(await chargeRequest({} as ChargeRequest)).toEqual({ kind: "refused_access", reason: "signed_out" });
  expect(await verifySale("order", Date.now())).toEqual({ kind: "unverified", reason: "signed_out" });
  expect(await findCodeRequest("7501")).toEqual({ kind: "failed", reason: "signed_out" });
});
