import type { OrderId } from "@core/src/features/orders/domain/order";
import type { NoticeDocumentKind, NotIssuedReason, SaleDocumentId } from "@core/src/features/orders/domain/team-notice";

export const documentRequestStates = ["waiting", "due", "issued", "not_issued", "skipped"] as const;
export type DocumentRequestState = (typeof documentRequestStates)[number];

/** An order delivered while automatic issue was on. Its `id` is the id of the document Yoyos issues for it. */
export type DocumentRequest = Readonly<{
  id: SaleDocumentId; orderId: OrderId; state: DocumentRequestState;
  /** Whether the seller who completed the order did it on a screen. */
  attended: boolean;
  reason: NotIssuedReason | null;
  /** The document that was not issued; null unless `reason` is set. */
  kind: NoticeDocumentKind | null;
  firstFailedAt: Date | null;
}>;

/** How a request leaves `due`. */
export type DocumentRequestSettlement =
  | Readonly<{ state: "issued" | "skipped" | "waiting" }>
  | Readonly<{ state: "not_issued"; reason: NotIssuedReason; kind: NoticeDocumentKind }>;
