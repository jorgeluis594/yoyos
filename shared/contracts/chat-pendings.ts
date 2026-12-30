import { z } from "zod";
import { undoRefusalSchema } from "@shared/contracts/order-review";
import { pickerProductSchema } from "@shared/contracts/orders";

const orderNumberSchema = z.number().int().safe().min(1001);
const version = z.literal(1);
const quantity = z.number().int().min(1).max(9999);
/** The pending's last change, as the read sent it; the client returns it unchanged. */
const revision = z.iso.datetime();
/** The open order and its highest change the seller saw when choosing. */
const seenSchema = z.strictObject({ orderId: z.uuid(), seq: z.number().int().min(0) });

/** `POST /api/messages/pendings`: 200, 400, 503. Every id must belong to the same chat. */
export const chatPendingsRequestSchema = z.strictObject({ version, messageIds: z.array(z.uuid()).min(1).max(100) });
export type ChatPendingsRequest = z.infer<typeof chatPendingsRequestSchema>;

export const chatPendingsResponseSchema = z.strictObject({
  version,
  /** Every alive pending, oldest first. Its length is the count of the strip. */
  pendings: z.array(z.strictObject({ id: z.uuid(), messageId: z.uuid() })),
  current: z.strictObject({
    id: z.uuid(), messageId: z.uuid(), revision,
    kind: z.enum(["product", "variant", "unrecognized", "unavailable"]),
    /** Only for `unavailable`. */
    name: z.string().nullable(),
    options: z.array(pickerProductSchema).max(4),
    known: z.record(z.string(), z.string()),
    quantity,
    question: z.string().min(1),
    seen: seenSchema.nullable(),
    /** Yoyos already asked it; only for a client that sends `x-automatic-replies: 1`. */
    askedByYoyos: z.literal(true).optional(),
  }).nullable(),
  resolutions: z.array(z.strictObject({
    id: z.uuid(), messageId: z.uuid(), byMe: z.boolean(),
    added: z.strictObject({ productName: z.string(), values: z.array(z.string()), quantity: z.number().int().min(1),
      createdOrder: z.strictObject({ id: z.uuid(), number: orderNumberSchema }).nullable() }).nullable(),
    undo: z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("available") }),
      z.strictObject({ kind: z.literal("refused"), reason: undoRefusalSchema }),
      z.strictObject({ kind: z.literal("none") }),
    ]),
  })),
});
export type ChatPendingsResponse = z.infer<typeof chatPendingsResponseSchema>;

/** `POST /api/messages/:messageId/pendings/:pendingId/add` */
export const addPendingRequestSchema = z.strictObject({ version, resolutionId: z.uuid(), revision, variantId: z.uuid(), quantity, seen: seenSchema.nullable() });
export type AddPendingRequest = z.infer<typeof addPendingRequestSchema>;
/** `POST /api/messages/:messageId/pendings/:pendingId/decline` */
export const declinePendingRequestSchema = z.strictObject({ version, resolutionId: z.uuid(), revision });
export type DeclinePendingRequest = z.infer<typeof declinePendingRequestSchema>;
/** `POST /api/messages/:messageId/pendings/:pendingId/ask`; `productId` is null only for an unrecognized pending. */
export const askPendingRequestSchema = z.strictObject({ version, askId: z.uuid(), revision, productId: z.uuid().nullable() });
export type AskPendingRequest = z.infer<typeof askPendingRequestSchema>;
export const askPendingResponseSchema = z.strictObject({ version, question: z.string().min(1) });
export type AskPendingResponse = z.infer<typeof askPendingResponseSchema>;
/** `POST /api/messages/resolutions/:resolutionId/undo` */
export const undoResolutionRequestSchema = z.strictObject({ version });
export type UndoResolutionRequest = z.infer<typeof undoResolutionRequestSchema>;
/** The answer of adding, declining and undoing. */
export const resolutionResponseSchema = z.strictObject({ version, resolutionId: z.uuid() });
export type ResolutionResponse = z.infer<typeof resolutionResponseSchema>;

/** 400, 404, 409, 422 and 503 of these endpoints. */
export const chatPendingsErrorSchema = z.strictObject({
  code: z.enum(["INVALID_INPUT", "NOT_FOUND", "PENDING_RESOLVED", "PENDING_CHANGED", "ORDER_CLOSED", "UNDO_REFUSED", "VARIANT_NOT_FOUND", "PRODUCT_NOT_FOUND",
    "QUANTITY_ABOVE_LIMIT", "SERVICE_UNAVAILABLE"]),
  error: z.string(),
  /** With `ORDER_CLOSED`. */
  orderNumber: orderNumberSchema.optional(),
  /** With `UNDO_REFUSED`. */
  reason: undoRefusalSchema.optional(),
  /** With `VARIANT_NOT_FOUND`. */
  variantId: z.uuid().optional(),
});
export type ChatPendingsError = z.infer<typeof chatPendingsErrorSchema>;
