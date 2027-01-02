import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { DeliveryCoverage } from "@shared/delivery-coverage";
import type { TakingPaymentMethod } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { Locations } from "@shared/locations";
import type { PreviewOrderTotal, QuoteForChatInput } from "@core/src/features/delivery-settings/application/quote-for-chat";
import type { ChatQuote } from "@core/src/features/delivery-settings/domain/chat-quote";
import type { PickupPoint } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { TakenOrder } from "@core/src/features/orders/application/read-taken-order";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OfferedDispatch } from "@shared/dispatch-days";
import type { SavedTakenDetails, SaveTakenDetailsInput } from "@core/src/features/orders/application/save-taken-details";

type Failure = Readonly<{ code: string; message: string }>;
type Done<T> = Promise<Result<T, Failure>>;

/** What the store offers a buyer to receive an order. */
export type OfferedTakingDelivery = Readonly<{ country: string; /** The places of the country; null without a catalog. */ locations: Locations | null; coverage: DeliveryCoverage; pickupPoint: PickupPoint | null }>;

/**
 * What an order taking needs of orders, delivery settings and payment methods, given by the composition root so that `automatic-replies`
 * imports the composition of none of them.
 */
export type TakingCapabilities = Readonly<{
  readTakenOrder: (orderId: OrderId, access: Readonly<{ companyId: CompanyId }>) => Done<TakenOrder | null>;
  /** Writes the day only if the order still has `from`; false when it changed meanwhile. */
  moveDispatchDay: (access: Readonly<{ companyId: CompanyId; orderId: OrderId }>, from: DispatchDate, to: DispatchDate) => Done<boolean>;
  /** The days an option dispatches from tomorrow; null without dispatch days. */
  readOptionDispatch: (companyId: CompanyId, optionId: DeliveryOptionId) => Done<OfferedDispatch | null>;
  saveTakenDetails: (input: SaveTakenDetailsInput, access: Readonly<{ companyId: CompanyId; orderId: OrderId }>) => Done<SavedTakenDetails>;
  /** Must run with no transaction open. */
  completeTakenOrder: (access: Readonly<{ companyId: CompanyId; orderId: OrderId }>) => Done<unknown>;
  offeredDelivery: (companyId: CompanyId) => Done<OfferedTakingDelivery>;
  quoteForChat: (input: QuoteForChatInput) => Done<ChatQuote>;
  activeFreeDeliveries: (companyId: CompanyId) => Done<readonly FreeDeliveryTerms[]>;
  previewOrderTotal: PreviewOrderTotal;
  /** The methods a message can write: wallets with a phone and bank transfers, in the store's order. */
  paymentMethods: (companyId: CompanyId) => Done<readonly TakingPaymentMethod[]>;
  /** The last change of what keeps a taking without an order: its waiting products and the ones declined that can still be brought back. */
  lastPendingChangeAt: (chatId: ChatId) => Done<Date | null>;
  /** How long a waiting product lives. */
  pendingTtlMs: number;
}>;
