import { z } from "zod";
import type { PostedMessage, Recipient } from "@core/src/features/messaging-connection/application/messaging-provider";
import type { OutgoingMessage } from "@core/src/features/messaging-connection/domain/outgoing-message";

/** The shapes of one send to Meta's `/{number}/messages`, and of its answer. */

const answerSchema = z.object({ messages: z.array(z.object({ id: z.string().min(1).max(512) })).min(1) });
const errorSchema = z.object({ error: z.object({ code: z.number(), error_subcode: z.number().optional() }) });

function contentOf(message: OutgoingMessage): Readonly<Record<string, unknown>> {
  if (message.kind === "text") return { type: "text", text: { body: message.text } };
  const rows = message.rows.map(({ id, title, description }) => ({ id, title, ...description === null ? {} : { description } }));
  return { type: "interactive", interactive: { type: "list", body: { text: message.text },
    action: { button: message.button, sections: [{ title: message.sectionTitle, rows }] } } };
}

/** `to` with the phone or `recipient` with the person's identifier, never both. `reference` comes back in the statuses. */
export const bodyOf = (recipient: Recipient, message: OutgoingMessage, reference: string): Readonly<Record<string, unknown>> => ({
  messaging_product: "whatsapp", recipient_type: "individual",
  ...recipient.kind === "phone" ? { to: recipient.phone } : { recipient: recipient.externalUserId },
  ...contentOf(message),
  biz_opaque_callback_data: reference,
});

type Cause = Extract<PostedMessage, { kind: "refused" }>["cause"];

function causeOf(status: number, code: number): Cause {
  if (code === 131042) return "payment";
  if (code === 131047) return "window_closed";
  if (code === 130429 || code === 131056) return "throughput";
  if (code === 190 || code === 10 || (code >= 200 && code <= 299)) return "access";
  return code === 131016 || status >= 500 ? "unavailable" : "other";
}

/** `status` is `null` without an answer. An answer that cannot be read may follow an accepted message. */
export function postedMessageOf({ status, body }: Readonly<{ status: number | null; body?: unknown }>): PostedMessage {
  if (status === null) return { kind: "unknown" };
  if (status >= 200 && status < 300) {
    const accepted = answerSchema.safeParse(body);
    return accepted.success ? { kind: "accepted", externalMessageId: accepted.data.messages[0]!.id } : { kind: "unknown" };
  }
  const refused = errorSchema.safeParse(body);
  if (!refused.success) return { kind: "unknown", providerErrorCode: `http_${status}` };
  const { code, error_subcode: subcode } = refused.data.error;
  return { kind: "refused", cause: causeOf(status, code), providerErrorCode: subcode === undefined ? String(code) : `${code}/${subcode}` };
}
