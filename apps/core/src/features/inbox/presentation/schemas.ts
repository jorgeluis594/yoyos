import { z } from "zod";
import { unshownKinds } from "@core/src/features/chats/unshown-kinds-composition";

/** What the web and core say to each other about the inbox. Web only: the installed app does not use it. */

const id = z.uuid();
const time = z.iso.datetime();

export const listChatsRequestSchema = z.object({
  limit: z.number().int().min(30).max(990),
  search: z.string().max(200).nullable(),
  filter: z.enum(["all", "unread"]),
  keep: id.nullable(),
});

export const chatParamsSchema = z.object({ chatId: id });

/** A cursor in the address: the time and the id of the oldest item loaded. */
export const cursorSchema = z.string().transform((value, context) => {
  const [at, cursorId, ...rest] = value.split("_");
  const parsed = z.tuple([time, id]).safeParse([at, cursorId]);
  if (!parsed.success || rest.length) {
    context.addIssue({ code: "custom", message: "Invalid cursor" });
    return z.NEVER;
  }
  return { at: new Date(parsed.data[0]), id: parsed.data[1] };
});

export const readChatQuerySchema = z.object({ before: cursorSchema.optional() });

export const markReadRequestSchema = z.object({ upTo: time });

const label = { id, name: z.string().nullable(), phone: z.string().nullable(), username: z.string().nullable(), lidSuffix: z.string().nullable() };

const freeMessagesSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("left"), left: z.number().int().positive() }),
  z.object({ kind: z.enum(["used", "charged", "stopped"]) }),
]);

const photoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready"), url: z.string() }),
  z.object({ kind: z.enum(["loading", "unavailable"]) }),
]);

const from = z.enum(["buyer", "buyer_unshown", "store", "yoyos"]);

const lastMessageSchema = z.object({
  from,
  text: z.string().nullable(),
  photo: z.boolean(),
  kind: z.enum(unshownKinds).nullable(),
  state: z.enum(["not_sent", "in_doubt"]).nullable(),
});

const orderInViewSchema = z.object({
  number: z.number().int().positive(),
  state: z.enum(["payment_review", "payment_pending", "payment_partial", "to_deliver", "shipped", "delivered"]),
});

export const listChatsResponseSchema = z.object({
  version: z.literal(1),
  serverNow: time,
  chats: z.array(z.object({ ...label, lastActivityAt: time, unread: z.number().int().nonnegative(), last: lastMessageSchema.nullable(),
    order: orderInViewSchema.nullable().optional() })),
  hasMore: z.boolean(),
  unreadChats: z.number().int().nonnegative(),
  freeMessages: freeMessagesSchema.nullable(),
  numberState: z.enum(["connected", "linked", "disconnected", "none", "unknown"]),
});

const yoyosStatusSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sent"), deliveredAt: time.nullable(), readAt: time.nullable() }),
  z.object({ kind: z.literal("not_sent"), reason: z.enum(["window_closed", "unknown_time", "out_of_stock", "refused", "disconnected", "other", "monthly_limit"]) }),
  z.object({ kind: z.literal("in_doubt") }),
]);

const markSchema = z.object({ kind: z.enum(["created", "changed"]), orderId: id, number: z.number().int().positive() });
const item = { id, at: time };

export const conversationItemSchema = z.discriminatedUnion("from", [
  z.object({ ...item, from: z.literal("buyer"), text: z.string().nullable(), photo: photoSchema.nullable(), marks: z.array(markSchema) }),
  z.object({ ...item, from: z.literal("buyer_unshown"), kind: z.enum(unshownKinds) }),
  z.object({ ...item, from: z.literal("store"), text: z.string().nullable(), photo: photoSchema.nullable() }),
  z.object({ ...item, from: z.literal("yoyos"), text: z.string(), status: yoyosStatusSchema }),
]);

const answerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("open"), until: time }),
  z.object({ kind: z.enum(["linked_phone", "disconnected", "other_number", "window_closed", "never_wrote", "unknown"]) }),
]);

/** An older page: only its items and where it ends. */
export const conversationPageResponseSchema = z.object({
  version: z.literal(1),
  serverNow: time,
  items: z.array(conversationItemSchema),
  nextCursor: z.string().nullable(),
});

export const conversationResponseSchema = conversationPageResponseSchema.extend({
  chat: z.object(label),
  answer: answerSchema,
  attendance: z.enum(["taking", "attending"]).nullable(),
  readUpTo: time.nullable(),
});

export type ListChatsRequest = z.input<typeof listChatsRequestSchema>;
export type ListChatsResponse = z.output<typeof listChatsResponseSchema>;
export type ConversationPageResponse = z.output<typeof conversationPageResponseSchema>;
export type ConversationResponse = z.output<typeof conversationResponseSchema>;
