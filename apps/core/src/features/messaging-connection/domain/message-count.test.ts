import { expect, test } from "vitest";
import { messageMonth } from "@core/src/features/messaging-connection/domain/message-count";

test("the month of the counter follows the time zone of the account", () => {
  const at = new Date("2027-01-01T03:00:00.000Z");
  expect(messageMonth(at, "America/Lima")).toBe("2026-12");
  expect(messageMonth(at, "Europe/Madrid")).toBe("2027-01");
});
