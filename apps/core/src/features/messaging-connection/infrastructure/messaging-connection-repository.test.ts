import { beforeEach, expect, test, vi } from "vitest";
import type { MessagingConnectionId } from "@core/src/features/messaging-connection/domain/messaging-connection";
import { findHolders, markCut } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";

const database = vi.hoisted(() => ({ query: vi.fn(), update: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/persistance", () => ({
  getCompanyId: () => "company-1",
  systemPrisma: { $queryRaw: database.query },
  prisma: { messagingConnection: { updateMany: database.update } },
}));

const calls = [
  ["find_holders", () => findHolders("900100200")],
  ["mark_cut", () => markCut("connection-1" as MessagingConnectionId, new Date("2027-01-14T15:00:00Z"))],
] as const;
const lost = ["Connection terminated unexpectedly", "Connection terminated", "Client has encountered a connection error and is not queryable"];
const failWith = (cause: Error) => {
  database.query.mockRejectedValue(cause);
  database.update.mockRejectedValue(cause);
};

beforeEach(() => { vi.resetAllMocks(); });

test.each(calls.flatMap(([stage, call]) => lost.map((message) => [stage, message, call] as const)))(
  "a connection lost during %s is a persistence failure: %s", async (stage, message, call) => {
    failWith(new Error(message));
    expect(await call()).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", stage } });
  });

test.each(calls)("any other error of %s is still thrown", async (_stage, call) => {
  for (const cause of [new Error("Something else"), new TypeError("Connection terminated unexpectedly")]) {
    failWith(cause);
    await expect(call()).rejects.toBe(cause);
  }
});
