import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import { openTeamNotice } from "@core/src/features/notifications/application/open-team-notice";

const open = (notice: Readonly<{ orderId: string | null; messageId: string | null }> | null, buyers: string | null = notice?.messageId ?? null) =>
  openTeamNotice("notice", { findNotice: async () => ok(notice), findBuyerMessage: async () => ok(buyers) });

test("a notice opens its order, else the customer's message, else the settings", async () => {
  expect(await open({ orderId: "order", messageId: "message" })).toEqual(ok({ kind: "order", orderId: "order" }));
  expect(await open({ orderId: null, messageId: "message" })).toEqual(ok({ kind: "customer_message", messageId: "message" }));
  expect(await open({ orderId: null, messageId: null })).toEqual(ok({ kind: "automatic_replies" }));
});

test("a notice on the seller's message opens the buyer's, and the settings without one", async () => {
  expect(await open({ orderId: null, messageId: "sellers" }, "buyers")).toEqual(ok({ kind: "customer_message", messageId: "buyers" }));
  expect(await open({ orderId: null, messageId: "sellers" }, null)).toEqual(ok({ kind: "automatic_replies" }));
});

test("a notice that does not exist is not found", async () => {
  expect(await open(null)).toMatchObject({ success: false, error: { code: "NOTICE_NOT_FOUND" } });
});
