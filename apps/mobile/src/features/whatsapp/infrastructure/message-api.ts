import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { internationalPhonePattern } from "@shared/phone";
import { contactUsernameSchema, registerWhatsAppMessageRequestSchema, registerWhatsAppMessageResponseSchema, type RegisterWhatsAppMessageRequest } from "@shared/contracts/whatsapp-messages";
import type { MessageApi } from "@mobile/features/whatsapp/application/ports";
import { parseCoreMessageId } from "@mobile/features/whatsapp/domain/ids";
import type { ContactData } from "@mobile/features/whatsapp/domain/identity";
import type { InboundMessage } from "@mobile/features/whatsapp/domain/inbound-message";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const unknownFieldBody = z.object({ issues: z.array(z.object({ reason: z.string() })) });

function isUnknownField(error: TransportError): boolean {
  if (error.http?.status !== 400) return false;
  const body = unknownFieldBody.safeParse(error.http.body);
  return body.success && body.data.issues.some((issue) => issue.reason === "UNKNOWN_FIELD");
}

/** Only what the contract accepts: an invalid field is left out, the message is still sent. */
function contactOf(contact: ContactData | undefined): RegisterWhatsAppMessageRequest["message"]["contact"] {
  if (contact === undefined) return undefined;
  const phone = contact.phone !== null && internationalPhonePattern.test(contact.phone) ? contact.phone : null;
  const username = contact.username !== null && contactUsernameSchema.safeParse(contact.username).success ? contact.username : null;
  if (phone === null && username === null) return undefined;
  return { ...(phone === null ? {} : { phone }), ...(username === null ? {} : { username }) };
}

/**
 * Builds the exact contract body field by field. The image download reference, the delivery id and local URIs
 * are never part of it.
 */
export function toRegisterRequest(
  message: InboundMessage & Readonly<{ coreImageId: string | null; contact?: ContactData; sentByUserId?: string | null }>,
): RegisterWhatsAppMessageRequest {
  const content = message.content;
  // Who sent it from Yoyos travels with the message: the person who registers it may be another one.
  const sentFromApp = message.sentByUserId != null && message.direction === "outgoing" && content.type === "text"
    ? { userId: message.sentByUserId } : undefined;
  return {
    version: 1,
    message: {
      id: message.id,
      accountId: message.accountId,
      chatId: message.chatId,
      whatsappMessageId: message.whatsappMessageId,
      direction: message.direction,
      // An unknown date is sent as no timestamp; the reception time is never substituted.
      ...(message.sentAt === null ? {} : { timestamp: message.sentAt.getTime() }),
      ...(contactOf(message.contact) === undefined ? {} : { contact: contactOf(message.contact) }),
      ...(sentFromApp === undefined ? {} : { sentFromApp }),
      ...(message.history ? { history: true as const } : {}),
      content: content.type === "text"
        ? { type: "text", text: content.text }
        : {
          type: "image",
          // An image not uploaded yet fails the contract check and is never sent.
          imageId: message.coreImageId ?? "",
          ...(content.caption === null ? {} : { caption: content.caption }),
        },
    },
  };
}

export function createMessageApi(request: Request): MessageApi {
  return {
    register: async (message) => {
      const validated = registerWhatsAppMessageRequestSchema.safeParse(toRegisterRequest(message));
      if (!validated.success) return err({ code: "INVALID_MESSAGE", message: "Message does not satisfy the core contract" });
      const response = await request("/api/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(validated.data),
      });
      if (!response.success) {
        // The history waits for a core that takes it, without spending an attempt.
        if (validated.data.message.history && (response.error.code === "FEATURE_OFF" || isUnknownField(response.error))) {
          return err({ code: "HISTORY_REFUSED", message: "Core does not take history now" });
        }
        // A core older than the sender field, after a wrong deploy order or a rollback: the message waits for it instead of being rejected.
        if (validated.data.message.sentFromApp !== undefined && isUnknownField(response.error)) {
          return err({ code: "SERVICE_UNAVAILABLE", message: "Core does not know the sender field yet" });
        }
        return response;
      }
      const parsed = registerWhatsAppMessageResponseSchema.safeParse(response.data);
      if (!parsed.success) return err({ code: "INVALID_RESPONSE", message: "Server returned an invalid message response" });
      const messageId = parseCoreMessageId(parsed.data.messageId);
      if (!messageId.success) return err({ code: "INVALID_RESPONSE", message: "Server returned an invalid message id" });
      return ok({ status: parsed.data.status, messageId: messageId.data });
    },
  };
}
