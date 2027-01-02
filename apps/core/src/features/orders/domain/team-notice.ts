import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";

export type TeamNoticeId = string & { readonly __brand: "TeamNoticeId" };

/** Why a handover did not start. */
export const handoverRefusals = [
  "no_clear_product", "has_payment", "order_closed", "no_stock", "no_payment_method", "no_delivery_method", "window_closed", "monthly_limit",
] as const;
export type HandoverRefusal = (typeof handoverRefusals)[number];

/** The data of the buyer or of the delivery an order can still lack. Options of a product are listed apart, with the product. */
export const takingData = [
  "name", "phone", "method", "district", "province", "address", "agency", "delivery_option", "document", "recipient_name", "recipient_phone",
] as const;
export type TakingDatum = (typeof takingData)[number];

/** The tax documents a notice may name. */
export const noticeDocumentKinds = ["consumer", "business"] as const;
export type NoticeDocumentKind = (typeof noticeDocumentKinds)[number];

/** Why an order that asked for its document did not get it. */
export const notIssuedReasons = ["buyer_document_missing", "business_data_missing", "invoicing_unavailable", "failed"] as const;
export type NotIssuedReason = (typeof notIssuedReasons)[number];

/** A sale document of `invoicing`, which `orders` never imports. */
export type SaleDocumentId = string & { readonly __brand: "SaleDocumentId" };

type NoData = Readonly<Record<string, never>>;
type NoticeOf<Kind extends string, Data> = Readonly<{ kind: Kind; data: Data }>;

/** What a team notice says. Ids, option names and reasons only: never the words or data of the buyer. */
export type TeamNoticeContent =
  | NoticeOf<"handover_unclear" | "seller_wrote_first" | "started_without_product", NoData>
  | NoticeOf<"handover_refused", Readonly<{ reason: HandoverRefusal; productId: ProductId | null }>>
  | NoticeOf<"data_missing", Readonly<{ missing: readonly TakingDatum[]; products: readonly Readonly<{ productId: ProductId; options: readonly string[] }>[] }>>
  | NoticeOf<"district_not_covered" | "total_changed" | "delivery_raised_total" | "message_not_sent" | "closing_not_sent", NoData>
  | NoticeOf<"out_of_stock" | "paid_waiting_stock", Readonly<{ productIds: readonly ProductId[] }>>
  | NoticeOf<"free_messages_ending" | "free_messages_used" | "sending_stopped", NoData>
  | NoticeOf<"document_not_issued", Readonly<{ kind: NoticeDocumentKind; reason: NotIssuedReason }>>
  | NoticeOf<"document_rejected" | "document_to_send", Readonly<{ saleDocumentId: SaleDocumentId }>>;

/**
 * A notice to the team that does not belong to one buyer message. `orderId`, else `messageId`, is where it opens; with neither, the settings
 * of the automatic replies. A second notice with the same `dedupeKey` is not recorded.
 */
export type TeamNotice = TeamNoticeContent & Readonly<{ dedupeKey: string; orderId: OrderId | null; messageId: ChatMessageId | null }>;
