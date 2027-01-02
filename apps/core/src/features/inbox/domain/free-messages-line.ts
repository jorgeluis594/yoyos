import { freeMessagesPerMonth } from "@core/src/features/messaging-connection/domain/message-count";

/** The line about the month's free messages under the title of the list. */
export type FreeMessagesLine =
  | Readonly<{ kind: "left"; left: number }>
  | Readonly<{ kind: "used" }> | Readonly<{ kind: "charged" }> | Readonly<{ kind: "stopped" }>;

/** From here on the line is shown. */
const warnFrom = 800;

/** Above the free ones a message only leaves with a card, so it is charged; at exactly the free ones Yoyos cannot tell whether there is one. */
export function freeMessagesLine(count: Readonly<{ sent: number; stopped: boolean }> | null): FreeMessagesLine | null {
  if (!count) return null;
  if (count.stopped) return { kind: "stopped" };
  if (count.sent < warnFrom) return null;
  if (count.sent < freeMessagesPerMonth) return { kind: "left", left: freeMessagesPerMonth - count.sent };
  return { kind: count.sent > freeMessagesPerMonth ? "charged" : "used" };
}
