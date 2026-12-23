import { expect, test, vi } from "vitest";
import { readPaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";

const wallet = { id: "00000000-0000-4000-8000-000000000001", version: 1, kind: "digital_wallet", name: "Yape Rosa", visibleToBuyers: true, provider: "Yape", walletProvider: "yape",
  holder: "Rosa", image: { id: "00000000-0000-4000-8000-0000000000f1", url: "https://cdn.example/qr.png" } };
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

test("reads the company's methods from the management endpoint", async () => {
  const fetcher = answer({ methods: [wallet], limit: 20 });
  expect(await readPaymentMethods(fetcher)).toEqual({ kind: "ready", methods: [wallet] });
  expect(fetcher).toHaveBeenCalledWith("/api/company/payment-methods?include=card", expect.objectContaining({ credentials: "same-origin", cache: "no-store" }));
});

test("a list that is empty is ready, never unavailable", async () => {
  expect(await readPaymentMethods(answer({ methods: [], limit: 20 }))).toEqual({ kind: "ready", methods: [] });
});

test("an error answer, an unexpected body and a lost request are all unavailable", async () => {
  expect(await readPaymentMethods(answer({ code: "SERVICE_UNAVAILABLE", error: "x" }, 503))).toEqual({ kind: "unavailable" });
  expect(await readPaymentMethods(answer({ methods: "nope" }))).toEqual({ kind: "unavailable" });
  expect(await readPaymentMethods(vi.fn(async () => { throw new TypeError("offline"); }) as unknown as typeof fetch)).toEqual({ kind: "unavailable" });
});
