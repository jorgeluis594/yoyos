import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { parseChatMessageProcessed, parsePaymentReported, parseTeamNoticeDue } from "@core/src/features/orders/infrastructure/event-payloads";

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

test("parses team_notice_due with its strict payload", () => {
  const payload = { companyId: "3f1b9a52-7c1e-4d8a-9b2f-1a2b3c4d5e6f", noticeId: "8c2d4e6f-1a3b-4c5d-8e7f-9a0b1c2d3e4f" };
  expect(parseTeamNoticeDue(payload)).toEqual(ok(payload));
  for (const invalid of [{ ...payload, noticeId: "1" }, { companyId: payload.companyId }, { ...payload, extra: true }])
    expect(parseTeamNoticeDue(invalid)).toMatchObject({ success: false, error: { code: "INVALID_EVENT" } });
});
