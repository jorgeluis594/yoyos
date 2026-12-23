import { finishAttempt } from "@mobile/features/whatsapp/domain/outgoing-message";
import type { SendOutcome } from "@mobile/modules/whatsapp/types";

const outcomes: readonly SendOutcome[] = [{ kind: "accepted", timestamp: null }, { kind: "not_sent" }, { kind: "refused", code: 463 }, { kind: "unconfirmed" }];
const first = { mayHaveArrived: false, delivered: false };

test("a first attempt is sent only when accepted, and in doubt only when the frame left", () => {
  expect(outcomes.map((outcome) => finishAttempt(first, outcome))).toEqual([
    { kind: "sent" }, { kind: "failed", failure: "not_connected" }, { kind: "failed", failure: "refused" }, { kind: "failed", failure: "in_doubt" },
  ]);
});

test("a failed retry of a message in doubt stays in doubt, also when it did not leave", () => {
  const retry = { mayHaveArrived: true, delivered: false };
  const doubt = { kind: "failed", failure: "in_doubt" };
  expect(outcomes.map((outcome) => finishAttempt(retry, outcome))).toEqual([{ kind: "sent" }, doubt, doubt, doubt]);
});

test("a delivery signal during an attempt ends it as sent", () => {
  for (const outcome of outcomes) expect(finishAttempt({ mayHaveArrived: true, delivered: true }, outcome)).toEqual({ kind: "sent" });
});
