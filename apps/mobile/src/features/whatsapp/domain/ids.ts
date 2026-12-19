import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

type Brand<Name extends string> = string & { readonly __brand: Name };

export type NativeMessageId = Brand<"NativeMessageId">;
export type PhoneId = Brand<"PhoneId">;
export type MessageDraft = Brand<"MessageDraft">;
export type InboxSequence = Brand<"InboxSequence">;
export type WhatsAppAccountId = Brand<"WhatsAppAccountId">;
export type WhatsAppChatId = Brand<"WhatsAppChatId">;
export type ProtocolMessageId = Brand<"ProtocolMessageId">;
export type ImageDownloadReference = Brand<"ImageDownloadReference">;
export type CompanyId = Brand<"CompanyId">;
export type UserId = Brand<"UserId">;
export type LinkId = Brand<"LinkId">;
export type CoreMessageId = Brand<"CoreMessageId">;

export type IdError = Readonly<{ code: "INVALID_ID"; message: string; field: string }>;

const lidSchema = z.string().regex(/^[0-9]+@lid$/);
const nativeMessageIdSchema = z.string().regex(/^wa-message:v1:[A-Za-z0-9_-]+$/);
// Lookup key only: never shown, never synced, never identifies a chat.
const phoneIdSchema = z.string().regex(/^[0-9]+@s\.whatsapp\.net$/);
// Opaque Go content; TypeScript never reads inside it.
const messageDraftSchema = z.string().max(64 * 1024).regex(/^wa-draft:v1:[A-Za-z0-9_-]+$/);
const inboxSequenceSchema = z.number().int().positive().safe();
const imageReferenceSchema = z.string().regex(/^wa-image:v1:.+$/);
const nonEmptySchema = z.string().min(1);

function parseBranded<T extends string>(schema: z.ZodType<string>, value: string, field: string): Result<T, IdError> {
  return schema.safeParse(value).success
    ? ok(value as T)
    : err({ code: "INVALID_ID", message: `Invalid ${field}`, field });
}

export const parseAccountId = (value: string, field = "accountId") => parseBranded<WhatsAppAccountId>(lidSchema, value, field);
export const parseChatId = (value: string, field = "chatId") => parseBranded<WhatsAppChatId>(lidSchema, value, field);
export const parseNativeMessageId = (value: string, field = "id") => parseBranded<NativeMessageId>(nativeMessageIdSchema, value, field);
export const parsePhoneId = (value: string, field = "phoneId") => parseBranded<PhoneId>(phoneIdSchema, value, field);
export const parseMessageDraft = (value: string, field = "draft") => parseBranded<MessageDraft>(messageDraftSchema, value, field);
export function parseInboxSequence(value: number, field = "sequence"): Result<InboxSequence, IdError> {
  return inboxSequenceSchema.safeParse(value).success
    ? ok(value as unknown as InboxSequence)
    : err({ code: "INVALID_ID", message: `Invalid ${field}`, field });
}
export const parseImageReference = (value: string, field = "reference") => parseBranded<ImageDownloadReference>(imageReferenceSchema, value, field);
export const parseProtocolMessageId = (value: string, field = "whatsappMessageId") => parseBranded<ProtocolMessageId>(nonEmptySchema, value, field);
export const parseCompanyId = (value: string, field = "companyId") => parseBranded<CompanyId>(nonEmptySchema, value, field);
export const parseUserId = (value: string, field = "userId") => parseBranded<UserId>(nonEmptySchema, value, field);
export const parseLinkId = (value: string, field = "linkId") => parseBranded<LinkId>(nonEmptySchema, value, field);
export const parseCoreMessageId = (value: string, field = "messageId") => parseBranded<CoreMessageId>(nonEmptySchema, value, field);
