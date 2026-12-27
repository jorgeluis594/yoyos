import { err, ok } from "@shared/functional";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { keptChargeOf, saleOf } from "../testing/charge-fixtures";
import { createSaleApi } from "./sale-api";

const charge = keptChargeOf();
const failed = (status: number, code: string, transport: TransportError["code"] = "API_ERROR") =>
  err({ code: transport, message: code, http: { status, body: { code, error: code } } });
const answering = (answer: unknown) => createSaleApi(jest.fn().mockResolvedValue(answer));

test("a kept charge is sent with its own ids and amounts", async () => {
  const request = jest.fn().mockResolvedValue(ok({ sale: saleOf(charge) }));
  expect(await createSaleApi(request).send(charge)).toEqual({ kind: "recorded", sale: saleOf(charge) });
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    orderId: charge.attempt.orderId, shiftId: charge.shiftId, sellerId: "seller", expectedTotal: { amount: 49, currency: "PEN" },
    items: [{ variantId: charge.lines[0]!.variant.variantId, quantity: 1 }],
    payments: [{ paymentId: charge.attempt.paymentIds[0], amount: { amount: 49, currency: "PEN" } }],
  });
});

test("an access refusal or too many requests is a refusal", async () => {
  expect(await answering(failed(403, "FEATURE_OFF", "FEATURE_OFF")).send(charge)).toEqual({ kind: "refused", error: { code: "FEATURE_OFF" } });
  expect(await answering(failed(429, "ANY", "RATE_LIMITED")).send(charge)).toEqual({ kind: "refused", error: { code: "RATE_LIMITED" } });
  expect(await answering(failed(409, "REGISTER_CLOSED")).send(charge)).toEqual({ kind: "refused", error: { code: "REGISTER_CLOSED" } });
  expect(await answering(failed(409, "ORDER_ALREADY_EXISTS")).send(charge)).toEqual({ kind: "recorded_before" });
});

test("a request cancelled by the phone after sending is a charge in doubt", async () => {
  for (const answer of [err({ code: "OPERATION_CANCELLED", message: "Session changed" }), err({ code: "NETWORK_ERROR", message: "lost" }),
    failed(503, "PERSISTENCE_UNAVAILABLE"), failed(422, "SOMETHING_NEW"), ok({ unexpected: true })]) {
    expect(await answering(answer).send(charge)).toEqual({ kind: "lost" });
  }
});

test("only «not found» says a sale does not exist", async () => {
  expect(await answering(failed(404, "ORDER_NOT_FOUND")).readSale("id")).toEqual({ kind: "missing" });
  expect(await answering(failed(403, "PERMISSION_DENIED", "PERMISSION_DENIED")).readSale("id")).toEqual({ kind: "unreadable", reason: "no_access" });
  expect(await answering(failed(500, "INVALID_STORED_DATA")).readSale("id")).toEqual({ kind: "unreadable", reason: "no_answer" });
});

test("a voucher refused has failed, and one without an answer is asked again", async () => {
  const request = (answer: unknown) => answering(answer).requestVoucher("order", "document", { kind: "sales_note" }, "");
  expect(await request(ok({ documentId: charge.attempt.documentId }))).toBe("issued");
  expect(await request(failed(409, "ORDER_CANCELLED"))).toBe("failed");
  expect(await request(failed(503, "PERSISTENCE_UNAVAILABLE"))).toBe("lost");
});
