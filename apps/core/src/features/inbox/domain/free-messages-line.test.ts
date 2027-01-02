import { expect, test } from "vitest";
import { freeMessagesLine } from "@core/src/features/inbox/domain/free-messages-line";

const line = (sent: number, stopped = false) => freeMessagesLine({ sent, stopped }, 1000);

test("the month line says charged only past the free messages", () => {
  expect([freeMessagesLine(null, 1000), line(799)]).toEqual([null, null]);
  expect([line(800), line(999)]).toEqual([{ kind: "left", left: 200 }, { kind: "left", left: 1 }]);
  expect([line(1000), line(1001), line(1000, true)]).toEqual([{ kind: "used" }, { kind: "charged" }, { kind: "stopped" }]);
});
