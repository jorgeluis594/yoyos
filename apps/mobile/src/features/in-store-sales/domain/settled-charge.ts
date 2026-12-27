import type { VoucherOutcome } from "@shared/in-store-charge";
import type { ChargedSale, ChargeRefusal } from "@shared/in-store-sale";

/** The refusals of the sale, plus those that any request of the app can get. */
export type RefusedCharge = ChargeRefusal | Readonly<{ code: "UNAUTHENTICATED" | "ACCESS_DEACTIVATED" | "PERMISSION_DENIED" | "FEATURE_OFF" | "RATE_LIMITED" }>;
export type SettledCharge =
  | Readonly<{ kind: "recorded"; sale: ChargedSale; voucher: VoucherOutcome | "none" }>
  | Readonly<{ kind: "not_recorded" }>
  | Readonly<{ kind: "refused"; error: RefusedCharge }>
  | Readonly<{ kind: "not_sent" | "cannot_keep" }>
  | Readonly<{ kind: "unverified"; reason: "no_answer" | "no_access" }>;

/** How one sending of a charge ended. `recorded_before`: its ids were already used, so the sale is read. `lost`: nobody knows. */
export type Sending =
  | Readonly<{ kind: "recorded"; sale: ChargedSale }>
  | Readonly<{ kind: "refused"; error: RefusedCharge }>
  | Readonly<{ kind: "recorded_before" | "lost" }>;
/** One read of a sale by its id. Only `missing` says it was not recorded. */
export type SaleRead =
  | Readonly<{ kind: "found"; sale: ChargedSale }>
  | Readonly<{ kind: "missing" }>
  | Readonly<{ kind: "unreadable"; reason: "no_answer" | "no_access" }>;
/** One request of the voucher. */
export type VoucherRequested = VoucherOutcome;
