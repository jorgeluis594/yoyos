import { expect, test } from "vitest";
import { canMoveReply, canMoveTurn, type ReplyStatus, type TurnState } from "@core/src/features/automatic-replies/domain/reply-status";

test("a turn only moves along its lifecycle", () => {
  const states: readonly TurnState[] = ["open", "waiting", "replied", "closed"];
  const moves = states.flatMap((from) => states.filter((to) => canMoveTurn(from, to)).map((to) => `${from}>${to}`));
  expect(moves).toEqual(["open>waiting", "open>replied", "open>closed", "waiting>replied", "waiting>closed", "replied>open", "replied>waiting", "replied>closed"]);
});

test("a reply is settled once, except what the provider tells later and a cancelled one that is saved again", () => {
  const statuses: readonly ReplyStatus[] = [
    { kind: "saved", sendStartedAt: null }, { kind: "sent", at: new Date(0), externalMessageId: "one" }, { kind: "not_sent", reason: "refused" },
    { kind: "in_doubt" }, { kind: "cancelled", reason: "superseded" }, { kind: "cancelled", reason: "switched_off" },
  ];
  const kinds = ["saved", "sent", "not_sent", "in_doubt", "cancelled"] as const;
  expect(statuses.map((from) => kinds.filter((to) => canMoveReply(from, to)))).toEqual([
    ["sent", "not_sent", "in_doubt", "cancelled"], ["not_sent"], [], ["sent", "not_sent"], ["saved"], [],
  ]);
});
