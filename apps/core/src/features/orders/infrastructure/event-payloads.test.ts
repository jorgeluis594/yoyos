import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { parseChatMessageProcessed, parsePaymentReported } from "@core/src/features/orders/infrastructure/event-payloads";

const ids = { companyId: "00000000-0000-4000-8000-000000000001", messageId: "00000000-0000-4000-8000-000000000002" };

test("parses chat_message_processed with its strict payload", () => {
  expect(parseChatMessageProcessed(ids)).toEqual(ok(ids));
  for (const invalid of [{ ...ids, extra: 1 }, { companyId: ids.companyId }, { ...ids, messageId: "x" }, null])
    expect(parseChatMessageProcessed(invalid)).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});

test("parses payment_reported with its strict payload", () => {
  const payload = { companyId: ids.companyId, orderId: "00000000-0000-4000-8000-000000000003", paymentId: "00000000-0000-4000-8000-000000000004" };
  expect(parsePaymentReported(payload)).toEqual(ok(payload));
  for (const invalid of [{ ...payload, extra: 1 }, { companyId: ids.companyId, orderId: payload.orderId }, { ...payload, paymentId: "x" }, null])
    expect(parsePaymentReported(invalid)).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});
