/** How long after a send started the copy of a message without an external id can still be Yoyos's own. */
export const ownCopyMinutes = 10;

export type OwnMessage = Readonly<{ externalId: string | null; text: string; sendStartedAt: Date | null }>;
export type OutgoingMessage = Readonly<{ externalId: string | null; text: string | null; receivedAt: Date }>;

/**
 * Whether an outgoing message of the chat is one Yoyos sent: the same external id, whatever the state of ours, or the same text as one whose
 * send started up to 10 minutes before and has no external id yet (the copy that arrives before Meta's answer is saved).
 */
export function isOwnMessage(message: OutgoingMessage, own: readonly OwnMessage[]): boolean {
  return own.some((sent) => {
    if (sent.externalId !== null) return sent.externalId === message.externalId;
    if (sent.sendStartedAt === null || message.text === null || sent.text !== message.text) return false;
    return message.receivedAt.getTime() - sent.sendStartedAt.getTime() <= ownCopyMinutes * 60_000;
  });
}
