// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { chargeFailure, chargeMutation, codeQuery, catalogQuery, saleVerificationQuery, voucherApi } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { printTicketMutation, ticketUrl } from "@core/src/features/in-store-sales/presentation/print-ticket";
import { createQueryClient } from "@core/app/lib/query-client";
import { RequestError } from "@core/app/lib/request";
import { issueSaleDocumentMutation, issueSalesNoteMutation } from "@core/src/features/invoicing/client-composition";
import type { ChargeRequest } from "@core/src/features/in-store-sales/presentation/schemas";

afterEach(() => vi.unstubAllGlobals());

const voucherRequests = { queryClient: createQueryClient(), issueDocument: issueSaleDocumentMutation.mutationFn, issueNote: issueSalesNoteMutation.mutationFn };
const signal = new AbortController().signal;

test("every request of the sale goes under the page's locale", async () => {
  const fetchStub = vi.fn(async () => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetchStub);
  window.history.replaceState(null, "", "/pt-BR/in-store-sale");

  await chargeMutation.mutationFn({} as ChargeRequest).catch(() => {});
  await saleVerificationQuery("order", Date.now()).queryFn({ signal }).catch(() => {});
  await createQueryClient().fetchInfiniteQuery(catalogQuery({ text: "polo", categoryId: null, branchId: null })).catch(() => {});
  await codeQuery("7501").queryFn({ signal }).catch(() => {});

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

test.each([
  ["nothing was sent", new RequestError(0, null), { kind: "not_sent" }],
  ["an expired session", new RequestError(401, null), { kind: "refused_access", reason: "signed_out" }],
  ["a typed refusal", new RequestError(409, { error: { code: "REGISTER_CLOSED" } }), { kind: "refused", error: { code: "REGISTER_CLOSED" } }],
  ["a server failure, even typed", new RequestError(503, { error: { code: "REGISTER_CLOSED" } }), { kind: "in_doubt" }],
  ["an unreadable refusal", new RequestError(409, null), { kind: "in_doubt" }],
  ["a lost or unreadable answer", new TypeError("Failed to fetch"), { kind: "in_doubt" }],
])("a failed charge with %s", (_name, error, expected) => {
  expect(chargeFailure(error)).toEqual(expected);
});
