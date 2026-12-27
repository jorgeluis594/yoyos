import type { Attempt, Sent } from "@shared/in-store-charge";
import type { PaymentRow } from "@shared/in-store-payment-rows";
import type { SaleLine } from "@shared/in-store-sale-lines";
import type { VoucherInput } from "@shared/in-store-voucher";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";

type Named = Readonly<{ id: string; name: string }>;

/** What verifies a charge and shows it again. It is kept on the phone from before the first sending until the charge ends. */
export type KeptCharge = Readonly<{
  attempt: Attempt;
  shiftId: string;
  /** Total, change, voucher, customer name and whether a voucher was offered. */
  sent: Omit<Sent, "at">;
  lines: readonly SaleLine[];
  rows: readonly PaymentRow[];
  voucher: VoucherInput;
  customer: DraftCustomer | null;
  seller: Named;
  branch: Named | null;
}>;

/** Whose charge it is: another account on the same phone does not see it. */
export type ChargeAccess = Readonly<{ companyId: string; personId: string }>;

/**
 * What is read back. `charge` is `null` when its parts cannot be read: the head still says which sale to verify and which
 * voucher it asked for.
 */
export type KeptRead = Readonly<{ orderId: string; voucher: Sent["voucher"]["kind"]; charge: KeptCharge | null }>;
