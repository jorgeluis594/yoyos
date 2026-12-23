import { z } from "zod";
import type { Result } from "@shared/result";
import type { InboxEntry, SendOutcome, WhatsAppClient, WhatsAppError } from "@mobile/modules/whatsapp/types";

const timeoutMs = 30_000;

// The last message tried, kept so the same identity and text can be sent again after the app was closed.
const storedSendSchema = z.object({
  chatId: z.string(), accountId: z.string(), whatsappMessageId: z.string(), text: z.string(), number: z.number().int().positive(),
});
export type StoredSend = z.infer<typeof storedSendSchema>;

export type ProofEntry = Readonly<{ key: string; at: Date } & (
  | { type: "outcome"; whatsappMessageId: string; text: string; outcome: SendOutcome }
  | { type: "delivery"; chatId: string; whatsappMessageIds: readonly string[] }
  | { type: "failed" }
)>;

export type SendProofDeps = Readonly<{
  client: Pick<WhatsAppClient, "supportsSending" | "newOutgoingMessage" | "sendText">;
  storage: Readonly<{ read(): Promise<string | null>; write(value: string): Promise<void> }>;
  now: () => Date;
}>;

/** Proves a send on a real phone. Its log lives in memory and it never touches the message database. */
export function createSendProof(deps: SendProofDeps) {
  let entries: readonly ProofEntry[] = [];
  let attempts = 0;
  const listeners = new Set<() => void>();
  const add = (entry: ProofEntry) => {
    // Newest first. An inbox entry that is read again keeps its first time.
    if (entries.some((known) => known.key === entry.key)) return;
    entries = [entry, ...entries];
    listeners.forEach((listener) => listener());
  };

  const last = async (): Promise<StoredSend | null> => {
    const value = await deps.storage.read();
    if (value === null) return null;
    try {
      return storedSendSchema.safeParse(JSON.parse(value)).data ?? null;
    } catch {
      return null;
    }
  };

  const send = async ({ number: _number, ...message }: StoredSend) => {
    const sent = await deps.client.sendText({ ...message, timeoutMs });
    const key = `attempt:${++attempts}`;
    add(sent.success
      ? { key, at: deps.now(), type: "outcome", whatsappMessageId: message.whatsappMessageId, text: message.text, outcome: sent.data }
      : { key, at: deps.now(), type: "failed" });
  };

  return {
    supportsSending: () => deps.client.supportsSending(),
    entries: () => entries,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    last,
    async sendNew(input: Readonly<{ accountId: string; chatId: string; text: (number: number) => string }>) {
      const number = ((await last())?.number ?? 0) + 1;
      const identity = await deps.client.newOutgoingMessage({ accountId: input.accountId, chatId: input.chatId });
      if (!identity.success) {
        add({ key: `attempt:${++attempts}`, at: deps.now(), type: "failed" });
        return;
      }
      const message = { chatId: input.chatId, accountId: input.accountId, whatsappMessageId: identity.data.whatsappMessageId, text: input.text(number), number };
      // Stored before sending: closing the app in the middle must still allow the resend.
      await deps.storage.write(JSON.stringify(message));
      await send(message);
    },
    async resend(chatId: string) {
      const message = await last();
      if (message?.chatId === chatId) await send(message);
    },
    async watchInbox(read: Promise<Result<readonly InboxEntry[], WhatsAppError>>) {
      const result = await read;
      if (result.success) {
        for (const entry of result.data) {
          if (entry.kind === "messageDelivery") add({ key: `delivery:${entry.sequence}`, at: deps.now(), type: "delivery", chatId: entry.chatId, whatsappMessageIds: entry.whatsappMessageIds });
        }
      }
      return result;
    },
  } as const;
}

export type SendProof = ReturnType<typeof createSendProof>;
