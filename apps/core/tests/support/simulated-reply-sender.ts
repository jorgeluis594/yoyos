import { ok } from "@shared/functional";
import type { ReplySender, SendOutcome } from "@core/src/features/automatic-replies/application/reply-sender";

/** What a call asked to send, with the words of its message. */
type Sent = Parameters<ReplySender["send"]>[0] & Readonly<{ text: string }>;
/** What the sender answers to each call, in order; past the last one it accepts. */
export type ScriptedAnswer = SendOutcome | "silence" | "throws";

/** The sender of the tests: it keeps what it was asked to send. Production cannot reach it. */
export function simulatedReplySender(script: readonly ScriptedAnswer[] = [], beforeAnswer: () => Promise<void> = async () => {}) {
  const sent: Sent[] = [];
  const sender: ReplySender = {
    connectionState: async () => ok("connected"),
    send: async (reply) => {
      sent.push({ ...reply, text: reply.message.text });
      const answer = script[sent.length - 1] ?? { kind: "sent" as const, externalMessageId: `yoyos-${reply.replyId}` };
      await beforeAnswer();
      if (answer === "throws") throw new Error("The connection dropped");
      if (answer === "silence") return new Promise<SendOutcome>(() => {});
      return answer;
    },
  };
  return { sender, sent };
}
