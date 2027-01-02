import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { chatAnswerState, type AnswerConnection, type ChatAnswerState } from "@core/src/features/inbox/domain/chat-answer-state";

export type InboxFailure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type ResolveAnswerStateDependencies = Readonly<{
  readConnection: () => Promise<Result<AnswerConnection, Readonly<{ code: string; message: string }>>>;
  /** Null without that chat. */
  chatNumberOf: (chatId: string, storePhone: string | null) => Promise<Result<Readonly<{ ofStoreNumber: boolean; linkedIdentity: boolean }> | null, InboxFailure>>;
  /** The buyer's last message, shown or not. */
  findLastBuyerMessage: (chatId: string) => Promise<Result<Readonly<{ at: Date }> | null, Readonly<{ message: string }>>>;
  clock: () => Date;
}>;

/** A connection that cannot be read gives `unknown`; the rest of what it reads is needed. */
export async function resolveAnswerState(chatId: string, deps: ResolveAnswerStateDependencies): Promise<Result<ChatAnswerState, InboxFailure>> {
  const connection = await deps.readConnection();
  if (!connection.success) return ok({ kind: "unknown" });
  const chatNumber = await deps.chatNumberOf(chatId, connection.data.kind === "not_connected" ? null : connection.data.phoneNumber);
  if (!chatNumber.success) return chatNumber;
  const last = await deps.findLastBuyerMessage(chatId);
  if (!last.success) return { success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: last.error.message } };
  return ok(chatAnswerState({ connection: connection.data, chatNumber: chatNumber.data ?? { ofStoreNumber: false, linkedIdentity: false },
    lastBuyerAt: last.data?.at ?? null, now: deps.clock() }));
}
