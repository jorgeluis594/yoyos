import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ScreenshotReading } from "@core/src/features/products/domain/screenshot-reading";
import { saveScreenshotCase, type SaveScreenshotCaseInput } from "@core/src/features/orders/application/save-screenshot-case";

const reading: ScreenshotReading = { location: { kind: "nothing_stands_out" }, candidates: [], choice: null, calls: [], durationMs: 5 };
const input: SaveScreenshotCaseInput = { companyId: "co", messageId: "m" as ChatMessageId, chatId: "c" as ChatId, orderId: null, pendingId: null, messageAt: new Date("2026-12-01T00:00:00Z"),
  reading, identification: { kind: "between", productIds: ["a" as ProductId, "b" as ProductId] } };

test("keeps the case of a screenshot with its taxonomy version and expiry", async () => {
  const insert = vi.fn(async () => ok(null));
  await saveScreenshotCase(input, { taxonomyVersion: () => "2026-11", retentionDays: 90, insertScreenshotCase: insert });
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({ decision: "between", taxonomyVersion: "2026-11", expiresAt: new Date("2027-03-01T00:00:00Z") }));
});

test("logs a failed insert and answers its error without throwing", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
  expect(await saveScreenshotCase(input, { taxonomyVersion: () => "v", retentionDays: 90, insertScreenshotCase: async () => err(failure) })).toEqual(err(failure));
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "screenshot_case_save_failed", errorCode: "PERSISTENCE_UNAVAILABLE", messageId: "m" }), expect.any(String));
  error.mockRestore();
});

test("sends no insert for a result that is no screenshot case", async () => {
  const insert = vi.fn(async () => ok(null));
  await saveScreenshotCase({ ...input, identification: { kind: "found", method: "qr", items: [], unknownCodes: [] } }, { taxonomyVersion: () => "v", retentionDays: 90, insertScreenshotCase: insert });
  expect(insert).not.toHaveBeenCalled();
});
