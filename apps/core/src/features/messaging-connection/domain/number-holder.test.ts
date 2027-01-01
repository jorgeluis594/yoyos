import { expect, test } from "vitest";
import type { CompanyId } from "@shared/identity";
import { holderAt, type NumberHolder } from "@core/src/features/messaging-connection/domain/number-holder";
import type { MessagingConnectionId, PhoneNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { NumberMark } from "@core/src/features/messaging-connection/domain/number-connection";

const storeA = "a" as CompanyId;
const storeB = "b" as CompanyId;
const now = new Date("2026-12-31T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const row = (companyId: CompanyId, disconnectedAt: Date | null = null): NumberHolder => ({
  companyId, connectionId: `connection-${companyId}` as MessagingConnectionId, status: disconnectedAt ? "disconnected" : "connected",
  connectedAt: minutesAgo(1000), disconnectedAt, phoneNumber: "+51900000100" as PhoneNumber,
});
const ended = (companyId: CompanyId, at: Date): NumberMark => ({ companyId, kind: "ended", at });
const connecting = (companyId: CompanyId, at: Date): NumberMark => ({ companyId, kind: "connecting", at });
const decide = (rows: NumberHolder[], marks: NumberMark[], sentAt: Date, history = false) => {
  const decision = holderAt(rows, marks, { sentAt, history }, now);
  return decision.kind === "store" ? decision.holder.companyId : decision.kind === "drop" ? decision.reason : decision.kind;
};

test("a message belongs to the business that held the number when it was sent", () => {
  // Store A was cut and store B connected the number.
  expect(decide([row(storeA, minutesAgo(30)), row(storeB)], [], minutesAgo(40))).toBe(storeA);
  expect(decide([row(storeA, minutesAgo(30)), row(storeB)], [], minutesAgo(10))).toBe(storeB);
  // Store A pressed Desconectar: what it held enters nowhere, never in B.
  expect(decide([row(storeB)], [ended(storeA, minutesAgo(30))], minutesAgo(40))).toBe("held_by_another_business");
  expect(decide([], [ended(storeA, minutesAgo(30))], minutesAgo(40))).toBe("no_holder");
  expect(decide([], [ended(storeA, minutesAgo(30))], minutesAgo(10))).toBe("no_holder");
  // Cut: a text sent before is stored, one sent after is not.
  expect([decide([row(storeA, minutesAgo(30))], [], minutesAgo(31)), decide([row(storeA, minutesAgo(30))], [], minutesAgo(29))]).toEqual([storeA, "no_holder"]);
  // Connected again after an ending of its own.
  expect(decide([row(storeA)], [ended(storeA, minutesAgo(30))], minutesAgo(40))).toBe(storeA);
});

test("history from the time of another business is dropped", () => {
  const marks = [ended(storeA, minutesAgo(30))];
  expect(decide([row(storeB)], marks, minutesAgo(40), true)).toBe("held_by_another_business");
  expect(decide([row(storeA, minutesAgo(30)), row(storeB)], [], minutesAgo(40), true)).toBe("held_by_another_business");
  expect(decide([row(storeB)], marks, minutesAgo(20), true)).toBe(storeB);
  expect(decide([row(storeA)], marks, minutesAgo(40), true)).toBe(storeA);
});

test("while a number is being connected a message without a holder is asked again", () => {
  expect(decide([], [connecting(storeA, minutesAgo(9))], minutesAgo(1))).toBe("retry");
  expect(decide([], [connecting(storeA, minutesAgo(11))], minutesAgo(1))).toBe("no_holder");
  expect(decide([row(storeB)], [connecting(storeA, minutesAgo(1))], minutesAgo(1))).toBe(storeB);
});
