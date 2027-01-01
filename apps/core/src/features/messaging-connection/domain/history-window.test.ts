import { expect, test } from "vitest";
import { historyWindowStart } from "@core/src/features/messaging-connection/domain/history-window";

const connectedAt = new Date("2026-12-31T12:00:00.000Z");
const before = (ms: number) => new Date(connectedAt.getTime() - ms);
const minute = 60_000;
const day = 24 * 60 * minute;
const enters = (sentAt: Date, accepted: boolean) => sentAt >= historyWindowStart(connectedAt, accepted);

test("without acceptance only the hour before the connection is kept", () => {
  expect([enters(before(40 * minute), false), enters(before(120 * minute), false)]).toEqual([true, false]);
});

test("with acceptance 29 days enter and 31 days do not", () => {
  expect([enters(before(29 * day), true), enters(before(31 * day), true)]).toEqual([true, false]);
});
