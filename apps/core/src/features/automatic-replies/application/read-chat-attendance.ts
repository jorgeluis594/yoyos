import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { defaultPauseMinutes, type ReplySettings } from "@core/src/features/automatic-replies/domain/reply-settings";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { isInProgress } from "@core/src/features/automatic-replies/domain/taking/taking-state";
import type { ChatId } from "@core/src/features/orders/domain/message-order";

/** `taking` an order, or `attending` the chat; null when Yoyos writes nothing by itself. */
export type ChatAttendance = "taking" | "attending" | null;

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
type Done<T> = Promise<Result<T, Failure>>;

export type ReadChatAttendanceDependencies = Readonly<{
  findSettings: () => Done<ReplySettings | null>;
  findUnfinishedTakings: (chatId: ChatId) => Done<readonly OrderTaking[]>;
  /** The messages Yoyos sent, which are not the seller's. */
  findOwnExternalIds: (chatId: ChatId) => Done<readonly string[]>;
  findLastSellerMessageTime: (chatId: ChatId, excludedExternalIds: readonly string[]) => Done<Date | null>;
  clock: () => Date;
}>;

export async function readChatAttendance(chatId: ChatId, deps: ReadChatAttendanceDependencies): Done<ChatAttendance> {
  const settings = await deps.findSettings();
  if (!settings.success) return settings;
  const takings = await deps.findUnfinishedTakings(chatId);
  if (!takings.success) return takings;
  if (takings.data.some((taking) => isInProgress(taking, settings.data))) return ok("taking");
  if (settings.data?.mode !== "attends") return ok(null);
  const own = await deps.findOwnExternalIds(chatId);
  if (!own.success) return own;
  const sellerLast = await deps.findLastSellerMessageTime(chatId, own.data);
  if (!sellerLast.success) return sellerLast;
  const pauseMs = (settings.data.pauseMinutes ?? defaultPauseMinutes) * 60_000;
  const paused = sellerLast.data !== null && deps.clock().getTime() < sellerLast.data.getTime() + pauseMs;
  return ok(paused ? null : "attending");
}
