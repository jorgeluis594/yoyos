import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { HeldMessagesDue, MessageAudioDue, MessageCreated, MessagePhotoDue } from "@core/src/features/chats/application/events";
import type { ChatMessageId, CompanyId } from "@core/src/features/chats/domain/mobile-message";

const messageCreatedSchema = z.strictObject({ companyId: z.uuid(), chatId: z.uuid(), messageId: z.uuid() });

export function parseMessageCreated(input: unknown): Result<MessageCreated, EventBusError> {
  const parsed = messageCreatedSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId as CompanyId, chatId: parsed.data.chatId, messageId: parsed.data.messageId as ChatMessageId })
    : err({ code: "INVALID_EVENT", message: "Invalid message created payload" });
}

const photoDueSchema = z.strictObject({ companyId: z.uuid(), chatId: z.uuid(), messageId: z.uuid(), mediaId: z.string().min(1), history: z.boolean() });
const heldDueSchema = z.strictObject({ companyId: z.uuid(), chatId: z.uuid() });

export function parseMessagePhotoDue(input: unknown): Result<MessagePhotoDue, EventBusError> {
  const parsed = photoDueSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId as CompanyId, chatId: parsed.data.chatId, messageId: parsed.data.messageId as ChatMessageId, mediaId: parsed.data.mediaId, history: parsed.data.history })
    : err({ code: "INVALID_EVENT", message: "Invalid message photo payload" });
}

/** An audio is asked for with the same fields. */
export const parseMessageAudioDue = (input: unknown): Result<MessageAudioDue, EventBusError> => parseMessagePhotoDue(input);

export function parseHeldMessagesDue(input: unknown): Result<HeldMessagesDue, EventBusError> {
  const parsed = heldDueSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId as CompanyId, chatId: parsed.data.chatId })
    : err({ code: "INVALID_EVENT", message: "Invalid held messages payload" });
}
