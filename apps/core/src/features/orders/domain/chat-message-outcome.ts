import { z } from "zod";
import { shipmentDoubtReasons, type ShipmentDoubtReason } from "@core/src/features/orders/domain/shipment-voucher";
import { receptionDoubtReasons, type ReceptionDoubtReason } from "@core/src/features/orders/domain/reception";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import { suggestedQuestionSchema, type SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { handoverRefusals, type HandoverRefusal } from "@core/src/features/orders/domain/team-notice";

export type ChatPendingId = string & { readonly __brand: "ChatPendingId" };
/** The order a payment request went to: the open one after the message, the closed latest one, or none. */
export type PaymentOrder = Readonly<{ kind: "open" | "closed"; orderId: OrderId }> | Readonly<{ kind: "none" }>;
/** `method: "qr"` is only in stored history: nothing writes it any more. */
export type ProductIdentification = Readonly<{ method: "qr" | "visual" | "text"; productId: ProductId; confidence: number | null }>;

export type ChatMessageFailureCode =
  | "MESSAGE_NOT_FOUND" | "CONTACT_NOT_FOUND" | "SELLER_UNAVAILABLE" | "CURRENCY_MISMATCH" | "INVALID_ORDER" | "INVALID_STORED_DATA"
  | "INVALID_MATCHER_RESPONSE" | "INVALID_EMBEDDING" | "INVALID_AI_RESPONSE" | "PHOTO_UNAVAILABLE" | "RETRIES_EXHAUSTED";

export type ChatMessageOutcome =
  | Readonly<{ kind: "added"; variantId: VariantId; quantity: PositiveInteger; identification: ProductIdentification }>
  | Readonly<{ kind: "removed" | "quantity_lowered"; variantId: VariantId; namedItem: boolean }>
  | Readonly<{ kind: "quantity_changed"; variantId: VariantId; quantity: PositiveInteger; namedItem: boolean }>
  | Readonly<{ kind: "variant_changed"; fromVariantId: VariantId; toVariantId: VariantId; namedItem: boolean }>
  | Readonly<{ kind: "mentioned_price_set"; variantId: VariantId }>
  | Readonly<{ kind: "ready" | "only_item_kept" | "order_closed"; orderId: OrderId }>
  | Readonly<{ kind: "no_intent" | "not_sales" | "variant_only" | "unnamed_add" | "image_with_request" | "no_open_order" }>
  | Readonly<{ kind: "not_identified"; source: "photo" | "text"; identification: ProductIdentification | null; silent: boolean;
    /** A screenshot of several products: the seller is handed the choice. Absent in outcomes stored before it existed. */ photoMiss?: "several_products" | null }>
  | Readonly<{ kind: "not_clear"; productIds: readonly ProductId[]; silent: boolean }>
  | Readonly<{ kind: "variant_missing" | "quantity_above_limit"; productId: ProductId; identification: ProductIdentification | null }>
  /** `offered`: what the option on sale held when the message was read; only a photo's refused value carries it. */
  | Readonly<{ kind: "variant_not_available"; productId: ProductId; identification: ProductIdentification | null; offered?: OfferedOption }>
  /** A value none of the photo's models sells: the seller chooses among these. */
  | Readonly<{ kind: "asked_variant_not_found"; productIds: readonly ProductId[] }>
  | Readonly<{ kind: "unclear_item"; orderId: OrderId | null; namedItem: boolean; namedProductId: ProductId | null }>
  | Readonly<{ kind: "new_order_after_closed"; orderId: OrderId; previousOrderId: OrderId }>
  | Readonly<{ kind: "pending_created" | "pending_updated" | "pending_completed"; pendingId: ChatPendingId }>
  | Readonly<{ kind: "pending_split"; pendingId: ChatPendingId; newPendingId: ChatPendingId }>
  | Readonly<{ kind: "pending_ended"; pendingId: ChatPendingId; reason: "declined" | "order_closed" | "expired" | "limit" | "product_not_available" }>
  | Readonly<{ kind: "reader_doubt" | "request_not_allowed"; orderId: OrderId | null }>
  | Readonly<{ kind: "invalid_action"; orderId: OrderId | null; reason: "unknown_reference" | "not_the_shown_product" | "quantity_not_whole" | "text_too_long" | "too_many_actions" | "quantity_below_zero" }>
  | Readonly<{ kind: "product_not_available"; productId: ProductId | null; reason: "not_sold" | "hidden" }>
  | Readonly<{ kind: "variant_for_several_pendings"; productIds: readonly ProductId[]; unnamed: number }>
  | Readonly<{ kind: "ready_with_pendings"; orderId: OrderId | null; productIds: readonly ProductId[]; unnamed: number }>
  | Readonly<{ kind: "caption_not_applied"; productId: ProductId; orderId: OrderId | null }>
  | Readonly<{ kind: "payment_requested"; order: PaymentOrder; productIds: readonly ProductId[]; unnamed: number }>
  /** A sure change after the seller took the checkout link, or after the order was confirmed or paid: it arms «Pedido #N cambió». */
  | Readonly<{ kind: "changed_after_link"; orderId: OrderId; /** The order was already confirmed or paid. */ afterCommitment?: true }>
  /** Questions the seller may send the buyer, structured; never buyer text. */
  | Readonly<{ kind: "questions"; questions: readonly SuggestedQuestion[] }>
  /** The seller's message gave the chat to Yoyos, or did not, or took it back. What the seller is told of these goes in team notices. */
  | Readonly<{ kind: "handed_over" | "seller_returned" }>
  | Readonly<{ kind: "not_handed_over"; reason: HandoverRefusal }>
  /** A capture registered as the payment of the order. `leftOut`: products still without their options. */
  | Readonly<{ kind: "payment_captured"; orderId: OrderId; leftOut: readonly ProductId[]; withoutDelivery: boolean }>
  | Readonly<{ kind: "payment_repeated"; orderId: OrderId }>
  /** A capture with no order to register it in; with an order, that one is cancelled. */
  | Readonly<{ kind: "capture_without_order"; orderId: OrderId | null }>
  | Readonly<{ kind: "photo_unknown" }>
  /** The order that appeared after a capture that had none. */
  | Readonly<{ kind: "order_after_capture"; orderId: OrderId }>
  /** The buyer's words marked the order delivered. */
  | Readonly<{ kind: "order_delivered"; orderId: OrderId }>
  /** They could not mark it; `told` is false when the seller had already been told this of the order. `productId` names what has no stock. */
  | Readonly<{ kind: "delivery_doubt"; orderId: OrderId; reason: ReceptionDoubtReason; told: boolean; productId?: ProductId }>
  /** What came of a photo the seller sent: not a voucher, not read for now, or a voucher that says nothing new. */
  | Readonly<{ kind: "no_voucher" | "voucher_not_read" | "voucher_nothing" }>
  /** The seller's voucher marked the order as sent. */
  | Readonly<{ kind: "order_shipped"; orderId: OrderId }>
  /** It could not mark it; `courier` is its name in the catalog, and `told` and `productId` are as in a delivery in doubt. */
  | Readonly<{ kind: "shipment_doubt"; orderId: OrderId; reason: ShipmentDoubtReason; courier: string; told: boolean; productId?: ProductId }>
  | Readonly<{ kind: "failed"; errorCode: ChatMessageFailureCode }>;

export type OfferedOption = Readonly<{ attribute: string; values: readonly [string, ...string[]] }>;

export type ChatMessageOutcomes = readonly [ChatMessageOutcome, ...ChatMessageOutcome[]];

/** What is stored for a read message: its outcomes and whether its notice was already claimed. */
export type StoredChatMessageOutcome = Readonly<{ outcomes: ChatMessageOutcomes; noticeSentAt: Date | null;
  /** Only of a message that left a turn. */ noticeDecision?: NoticeDecision }>;

const uuid = z.uuid();
const orderId = uuid.transform((value) => value as OrderId);
const productId = uuid.transform((value) => value as ProductId);
const variantId = uuid.transform((value) => value as VariantId);
const quantity = z.number().int().min(1).transform((value) => value as PositiveInteger);
const identification = z.strictObject({ method: z.enum(["qr", "visual", "text"]), productId, confidence: z.number().min(0).max(1).nullable() });
const pendingId = uuid.transform((value) => value as ChatPendingId);
const count = z.number().int().min(0);
const failureCode = z.enum(["MESSAGE_NOT_FOUND", "CONTACT_NOT_FOUND", "SELLER_UNAVAILABLE", "CURRENCY_MISMATCH", "INVALID_ORDER", "INVALID_STORED_DATA",
  "INVALID_MATCHER_RESPONSE", "INVALID_EMBEDDING", "INVALID_AI_RESPONSE", "PHOTO_UNAVAILABLE", "RETRIES_EXHAUSTED"]);

const paymentOrder = z.discriminatedUnion("kind", [z.strictObject({ kind: z.enum(["open", "closed"]), orderId }), z.strictObject({ kind: z.literal("none") })]);

const outcomeSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("added"), variantId, quantity, identification }),
  z.strictObject({ kind: z.enum(["removed", "quantity_lowered"]), variantId, namedItem: z.boolean() }),
  z.strictObject({ kind: z.literal("quantity_changed"), variantId, quantity, namedItem: z.boolean() }),
  z.strictObject({ kind: z.literal("variant_changed"), fromVariantId: variantId, toVariantId: variantId, namedItem: z.boolean() }),
  z.strictObject({ kind: z.literal("mentioned_price_set"), variantId }),
  z.strictObject({ kind: z.enum(["ready", "only_item_kept", "order_closed"]), orderId }),
  z.strictObject({ kind: z.enum(["no_intent", "not_sales", "variant_only", "unnamed_add", "image_with_request", "no_open_order"]) }),
  z.strictObject({ kind: z.literal("not_identified"), source: z.enum(["photo", "text"]), identification: identification.nullable(), silent: z.boolean(), photoMiss: z.literal("several_products").nullable().optional() }),
  z.strictObject({ kind: z.literal("not_clear"), productIds: z.array(productId), silent: z.boolean() }),
  z.strictObject({ kind: z.enum(["variant_missing", "quantity_above_limit"]), productId, identification: identification.nullable() }),
  z.strictObject({ kind: z.literal("variant_not_available"), productId, identification: identification.nullable(),
    offered: z.strictObject({ attribute: z.string().min(1), values: z.tuple([z.string().min(1)], z.string().min(1)) }).optional() }),
  z.strictObject({ kind: z.literal("asked_variant_not_found"), productIds: z.array(productId).min(1) }),
  z.strictObject({ kind: z.literal("unclear_item"), orderId: orderId.nullable(), namedItem: z.boolean(), namedProductId: productId.nullable() }),
  z.strictObject({ kind: z.literal("new_order_after_closed"), orderId, previousOrderId: orderId }),
  z.strictObject({ kind: z.enum(["pending_created", "pending_updated", "pending_completed"]), pendingId }),
  z.strictObject({ kind: z.literal("pending_split"), pendingId, newPendingId: pendingId }),
  z.strictObject({ kind: z.literal("pending_ended"), pendingId, reason: z.enum(["declined", "order_closed", "expired", "limit", "product_not_available"]) }),
  z.strictObject({ kind: z.enum(["reader_doubt", "request_not_allowed"]), orderId: orderId.nullable() }),
  z.strictObject({ kind: z.literal("invalid_action"), orderId: orderId.nullable(), reason: z.enum(["unknown_reference", "not_the_shown_product", "quantity_not_whole", "text_too_long", "too_many_actions", "quantity_below_zero"]) }),
  z.strictObject({ kind: z.literal("product_not_available"), productId: productId.nullable(), reason: z.enum(["not_sold", "hidden"]).default("not_sold") }),
  z.strictObject({ kind: z.literal("variant_for_several_pendings"), productIds: z.array(productId), unnamed: count }),
  z.strictObject({ kind: z.literal("ready_with_pendings"), orderId: orderId.nullable(), productIds: z.array(productId), unnamed: count }),
  z.strictObject({ kind: z.literal("caption_not_applied"), productId, orderId: orderId.nullable() }),
  z.strictObject({ kind: z.literal("payment_requested"), order: paymentOrder, productIds: z.array(productId), unnamed: count }),
  z.strictObject({ kind: z.literal("changed_after_link"), orderId, afterCommitment: z.literal(true).optional() }),
  z.strictObject({ kind: z.literal("questions"), questions: z.array(suggestedQuestionSchema).min(1).max(10) }),
  z.strictObject({ kind: z.literal("order_delivered"), orderId }),
  z.strictObject({ kind: z.literal("delivery_doubt"), orderId, reason: z.enum(receptionDoubtReasons), told: z.boolean(), productId: productId.optional() }),
  z.strictObject({ kind: z.enum(["no_voucher", "voucher_not_read", "voucher_nothing"]) }),
  z.strictObject({ kind: z.literal("order_shipped"), orderId }),
  z.strictObject({ kind: z.literal("shipment_doubt"), orderId, reason: z.enum(shipmentDoubtReasons), courier: z.string().min(1), told: z.boolean(), productId: productId.optional() }),
  z.strictObject({ kind: z.literal("failed"), errorCode: failureCode }),
  z.strictObject({ kind: z.enum(["handed_over", "seller_returned", "photo_unknown"]) }),
  z.strictObject({ kind: z.literal("not_handed_over"), reason: z.enum(handoverRefusals) }),
  z.strictObject({ kind: z.literal("payment_captured"), orderId, leftOut: z.array(productId), withoutDelivery: z.boolean() }),
  z.strictObject({ kind: z.enum(["payment_repeated", "order_after_capture"]), orderId }),
  z.strictObject({ kind: z.literal("capture_without_order"), orderId: orderId.nullable() }),
]);

/** Validates the outcomes JSON on write and on read; a stored mismatch is `INVALID_STORED_DATA`. */
export const chatMessageOutcomesSchema: z.ZodType<ChatMessageOutcomes> = z.tuple([outcomeSchema], outcomeSchema);
