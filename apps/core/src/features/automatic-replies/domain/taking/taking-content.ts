import type { DispatchDate } from "@shared/dispatch-date";
import type { Money } from "@shared/money";
import type { ReplyContent, ReplyLine, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";
import type { DistrictCode } from "@shared/locations";
import type { FreeDeliveryTerms } from "@shared/discounts";
import type { DeliveryRateId } from "@core/src/features/delivery-settings/domain/quotation";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { TakingDatum } from "@core/src/features/orders/domain/team-notice";

/** How the order is received and what of it is paid on receiving. */
export type TakingDelivery = Readonly<{
  method: "home" | "agency" | "store";
  /** Null when the store gives no price. */
  cost: Money | null;
  paidAtDestination: boolean;
  extraFee: Readonly<{ name: string; amount: Money; paidAtDestination: boolean }> | null;
}>;

/** A payment method that can be written in a message. */
export type TakingPaymentMethod =
  | Readonly<{ kind: "wallet"; provider: string; holder: string; phone: string }>
  | Readonly<{ kind: "transfer"; bank: string; holder: string; accountNumber: string; cci: string | null }>;

/** A home option, agency or pickup the buyer can choose in a list. */
export type TakingOffer = Readonly<{
  optionId: DeliveryOptionId;
  agencyId: DeliveryAgencyId | null;
  name: string;
  courier: string | null;
  address: string | null;
  /** What is paid now; null in a list that says no total. */
  total: Money | null;
  /** `amount` is what has a price and is paid there; `unpricedDelivery` says the delivery is paid there without one. */
  atDestination: Readonly<{ amount: Money | null; unpricedDelivery: boolean }>;
}>;

export type TakingList = Readonly<{
  offers: readonly TakingOffer[];
  /** Set when the district has no agency and these are of a wider place. */
  widened: Readonly<{ district: string; to: "province" | "department"; name: string }> | null;
  /** The district it was made for, kept in a list without amounts; messages stored before it lack it. */
  districtCode?: DistrictCode;
}>;

/** Where the closing says the order goes. */
export type TakingDestination =
  | Readonly<{ method: "home"; address: string; district: string }>
  | Readonly<{ method: "agency"; name: string; address: string }>
  | Readonly<{ method: "store"; name: string; address: string; instructions: string | null }>;

/** The quoted rate behind a delivery amount a message says: what the buyer is later charged for if they paid it. Never written in the text. */
export type QuotedRow = Readonly<{ optionId: DeliveryOptionId; agencyId: DeliveryAgencyId | null; districtCode: DistrictCode; rateId: DeliveryRateId; price: Money | null;
  /** The free delivery the row showed; null when it showed a charged one. */
  freeDelivery: FreeDeliveryTerms | null }>;

/** A delivery the buyer can mean: a home option, or an agency of an option. */
export type DeliveryRow = Pick<QuotedRow, "optionId" | "agencyId">;

/** Everything a message of a taking says: its text is written from this and checked against it. */
export type TakingContent = Readonly<{
  language: BuyerLanguage;
  products: readonly ReplyLine[];
  /** A product with options missing, or a doubtful one as the names of its candidates. */
  stillMissing: ReplyContent["stillMissing"];
  question: ReplyQuestion | null;
  /** Data asked of the buyer. */
  missing: readonly TakingDatum[];
  /** The ways of receiving the store offers, said when the buyer is asked which. */
  methods: readonly TakingDelivery["method"][];
  subtotal: Money | null;
  discount: Money | null;
  delivery: TakingDelivery | null;
  total: Money | null;
  paymentMethods: readonly TakingPaymentMethod[];
  list: TakingList | null;
  destination: TakingDestination | null;
  dispatch: Readonly<{ day: DispatchDate; arrival: DispatchDate | null }> | null;
  /** A closing of an order whose delivery is no longer pending: it does not say it is being prepared. */
  left?: boolean;
  /** One per amount of a list or of the single total; empty when the message says none. */
  quoted?: readonly QuotedRow[];
}>;

/** What a row of a sent list meant; the row id `<replyId>:<position>` points here. «Otra agencia» has none. */
export type ListOption = Readonly<{ optionId: DeliveryOptionId; agencyId: DeliveryAgencyId | null; total: Money | null }>;
