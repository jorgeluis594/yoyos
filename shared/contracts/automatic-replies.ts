import { z } from "zod";

const version = z.literal(1);
const pauseMinutes = z.number().int().min(1).max(1440);

/** A client that sends this header as `1` reads `askedByYoyos` in questions, pendings and reviews. */
export const automaticRepliesHeader = "x-automatic-replies";

/** `GET /api/automatic-replies/settings`, and the answer of its `PUT`: 200, 400, 409, 503. */
export const replySettingsResponseSchema = z.strictObject({
  version, on: z.boolean(), availability: z.enum(["available", "not_connected", "store_link_required"]), pauseMinutes,
});
export type ReplySettingsResponse = z.infer<typeof replySettingsResponseSchema>;

/** `PUT /api/automatic-replies/settings`. Each change carries only its own value: the last save wins. */
export const changeReplySettingsRequestSchema = z.strictObject({
  version,
  change: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("switch"), on: z.boolean() }),
    z.strictObject({ kind: z.literal("pause"), minutes: pauseMinutes }),
  ]),
});
export type ChangeReplySettingsRequest = z.infer<typeof changeReplySettingsRequestSchema>;

/** `POST /api/messages/replies`: 200, 400, 403, 503. The ids may belong to any chats of the company; unknown ones are ignored. */
export const chatRepliesRequestSchema = z.strictObject({ version, messageIds: z.array(z.uuid()).min(1).max(100) });
export type ChatRepliesRequest = z.infer<typeof chatRepliesRequestSchema>;

export const chatRepliesResponseSchema = z.strictObject({
  version,
  replies: z.array(z.strictObject({
    id: z.uuid(), messageId: z.uuid(), text: z.string().min(1),
    /** When it was sent, or else when it was created. */
    at: z.iso.datetime(),
    state: z.enum(["sending", "sent", "not_sent", "in_doubt"]),
    /** Only for `not_sent`. */
    reason: z.enum(["window_closed", "unknown_time", "out_of_stock", "refused", "disconnected", "other"]).nullable(),
  })),
});
export type ChatRepliesResponse = z.infer<typeof chatRepliesResponseSchema>;

/** 400, 409 and 503 of these endpoints. */
export const automaticRepliesErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "REPLY_CONNECTION_REQUIRED", "SUBDOMAIN_REQUIRED", "SERVICE_UNAVAILABLE"]),
  error: z.string(),
});
export type AutomaticRepliesError = z.infer<typeof automaticRepliesErrorSchema>;
