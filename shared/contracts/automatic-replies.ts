import { z } from "zod";

const version = z.literal(1);
const pauseMinutes = z.number().int().min(1).max(1440);
const mode = z.enum(["off", "takes_order", "attends"]);
/** `disconnected`: the business had a number and it is gone; `not_connected`: it never had one. */
const availability = z.enum(["available", "not_connected", "disconnected", "store_link_required"]);
/** The format is core's to judge (`INVALID_KEYWORD`); this only bounds the body. */
const keyword = z.string().max(200);
export type ReplyMode = z.infer<typeof mode>;
export type ReplyAvailability = z.infer<typeof availability>;

/** A client that sends this header as `1` reads `askedByYoyos` in questions, pendings and reviews. */
export const automaticRepliesHeader = "x-automatic-replies";

/** `GET /api/automatic-replies/settings`, and the answer of its `PUT`: 200, 400, 409, 503. */
export const replySettingsResponseSchema = z.strictObject({
  version, mode,
  /** `attends` only for a business with the feature of «Atiende solo». */
  modes: z.strictObject({ takes_order: availability, attends: availability.optional() }),
  /** Null: never saved, the screen shows its default. */
  keyword: z.string().nullable(), pauseMinutes,
});
export type ReplySettingsResponse = z.infer<typeof replySettingsResponseSchema>;

/** `PUT /api/automatic-replies/settings`. Each change carries only its own value: the last save wins. */
export const changeReplySettingsRequestSchema = z.strictObject({
  version,
  change: z.union([
    z.strictObject({ kind: z.literal("mode"), mode: z.literal("takes_order"), keyword }),
    z.strictObject({ kind: z.literal("mode"), mode: z.enum(["off", "attends"]) }),
    z.strictObject({ kind: z.literal("keyword"), keyword }),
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

/** `GET /api/automatic-replies/message-count`: 200, 403, 503. Null without a connected number. */
export const replyMessageCountResponseSchema = z.strictObject({
  version,
  count: z.strictObject({ sent: z.number().int().min(0), free: z.literal(1000), stopped: z.boolean() }).nullable(),
});
export type ReplyMessageCountResponse = z.infer<typeof replyMessageCountResponseSchema>;

/** 400, 409 and 503 of these endpoints. */
export const automaticRepliesErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "FEATURE_OFF", "INVALID_KEYWORD", "REPLY_CONNECTION_REQUIRED", "SUBDOMAIN_REQUIRED", "SERVICE_UNAVAILABLE"]),
  error: z.string(),
});
export type AutomaticRepliesError = z.infer<typeof automaticRepliesErrorSchema>;
