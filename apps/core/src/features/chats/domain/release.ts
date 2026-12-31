import type { PhotoState } from "@core/src/features/chats/domain/provider-message";

export type ReleasableMessage = Readonly<{ id: string; receivedAt: Date; photoState: PhotoState }>;

/**
 * Of the unpublished messages of a chat, in the order they must be read: a message is released when its photo is not being brought and no earlier
 * photo of the list still is within its wait. `heldUntil` is when the first wait that holds something ends; null when nothing is held.
 */
export function releasableMessages<Message extends ReleasableMessage>(messages: readonly Message[], now: Date, waitMs: number):
  Readonly<{ released: readonly Message[]; heldUntil: Date | null }> {
  const released: Message[] = [];
  let waitingUntil: number | null = null;
  let heldUntil: number | null = null;
  for (const message of messages) {
    if (message.photoState === "pending") {
      const end = message.receivedAt.getTime() + waitMs;
      if (end > now.getTime()) waitingUntil = Math.min(waitingUntil ?? end, end);
    } else if (waitingUntil === null) released.push(message);
    else heldUntil = waitingUntil;
  }
  return { released, heldUntil: heldUntil === null ? null : new Date(heldUntil) };
}
