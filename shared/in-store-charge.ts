import type { Money } from "@shared/money";
import type { ChargedSale, SaleVoucher } from "@shared/in-store-sale";

/** Payments are recorded one by one while the company counter is locked, so their number is limited (initial value, adjustable). */
export const maxInStorePayments = 20;
/** How the request for the voucher of a recorded sale ended. */
export type VoucherOutcome = "issued" | "failed" | "unknown";

/** The ids of one sale. Created when **Cobrar** first opens and renewed only after a recorded sale or a discarded one. */
export type Attempt = Readonly<{ orderId: string; paymentIds: readonly string[]; documentId: string }>;
export const newAttempt = (newId: () => string): Attempt =>
  ({ orderId: newId(), paymentIds: Array.from({ length: maxInStorePayments }, newId), documentId: newId() });

/** What the customer heard when the charge was sent, and what the voucher step needs; the change lives only here. */
export type Sent = Readonly<{ total: Money; change: Money | null; at: number; voucher: SaleVoucher; customerName: string;
  /** Whether a voucher could be chosen when it was sent. */
  voucherOffered: boolean }>;
export type ChargedVoucher = Readonly<{ kind: SaleVoucher["kind"]; outcome: VoucherOutcome | "none" }>;

export type ChargeState =
  | Readonly<{ step: "selling"; attempt: Attempt | null }>
  | Readonly<{ step: "charging" | "verifying" | "unverified"; attempt: Attempt; sent: Sent }>
  | Readonly<{ step: "issuing"; attempt: Attempt; sent: Sent; sale: ChargedSale; change: Money | null }>
  | Readonly<{ step: "charged"; sale: ChargedSale; change: Money | null; voucher: ChargedVoucher }>;

export type ChargeEvent =
  | Readonly<{ type: "open"; attempt: Attempt }>
  | Readonly<{ type: "confirm"; sent: Sent }>
  /** Nothing was recorded: refused, not sent, or verified as missing. The attempt keeps its ids. */
  | Readonly<{ type: "not_recorded" }>
  | Readonly<{ type: "lost" }>
  | Readonly<{ type: "cannot_verify" }>
  | Readonly<{ type: "check_again" }>
  | Readonly<{ type: "recorded"; sale: ChargedSale }>
  | Readonly<{ type: "voucher_done"; outcome: VoucherOutcome }>
  | Readonly<{ type: "new_sale" }>
  /** The first product of the next sale: the finished one leaves the screen. */
  | Readonly<{ type: "new_sale_started" }>;

export const initialCharge: ChargeState = { step: "selling", attempt: null };

/** An answer that does not belong to the current step changes nothing, so a lost charge can never become a second one. */
export function chargeReducer(state: ChargeState, event: ChargeEvent): ChargeState {
  switch (event.type) {
    case "open":
      return state.step === "selling" && !state.attempt ? { step: "selling", attempt: event.attempt } : state;
    case "confirm": return state.step === "selling" && state.attempt ? { step: "charging", attempt: state.attempt, sent: event.sent } : state;
    case "not_recorded": return state.step === "charging" || state.step === "verifying" ? { step: "selling", attempt: state.attempt } : state;
    case "lost": return state.step === "charging" ? { ...state, step: "verifying" } : state;
    case "cannot_verify": return state.step === "verifying" ? { ...state, step: "unverified" } : state;
    case "check_again": return state.step === "unverified" ? { ...state, step: "verifying" } : state;
    case "recorded": {
      if (state.step === "selling" || state.step === "charged" || state.step === "issuing") return state;
      // A sale recorded by an earlier attempt has another total: the change worked out for this one would be wrong.
      const same = event.sale.total.amount === state.sent.total.amount;
      const change = same ? state.sent.change : null;
      if (state.sent.voucher.kind === "none") return { step: "charged", sale: event.sale, change, voucher: { kind: "none", outcome: "none" } };
      return { step: "issuing", attempt: state.attempt, sent: state.sent, sale: event.sale, change };
    }
    case "voucher_done":
      return state.step === "issuing" ? { step: "charged", sale: state.sale, change: state.change, voucher: { kind: state.sent.voucher.kind, outcome: event.outcome } } : state;
    case "new_sale": return initialCharge;
    case "new_sale_started": return state.step === "charged" ? initialCharge : state;
  }
}
