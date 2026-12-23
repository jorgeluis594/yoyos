import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import type { RegisterShiftId } from "@core/src/features/orders/domain/order";

export type { RegisterShiftId };
export type CashRegisterId = string & { readonly __brand: "CashRegisterId" };

/** A shift in which sales are charged. `currency` of `openingAmount` is the company's at opening time. */
export type OpenShift = Readonly<{
  status: "open"; id: RegisterShiftId; registerId: CashRegisterId; openingAmount: Money; openedAt: Date; openedByUserId: UserId;
}>;

export type InvalidAmount = Readonly<{ code: "INVALID_AMOUNT"; message: string }>;

export function parseRegisterShiftId(value: unknown): Result<RegisterShiftId, Readonly<{ code: "INVALID_SHIFT_ID"; message: string }>> {
  const parsed = z.uuid().safeParse(value);
  return parsed.success ? ok(parsed.data as RegisterShiftId) : err({ code: "INVALID_SHIFT_ID", message: "Invalid shift id" });
}

/** 13 integer digits and 2 decimals: what `DECIMAL(15, 2)` holds. */
const maxCents = 999999999999999n;
const openingAmount = z.number().finite().min(0).refine((value) => /^\d+(?:\.\d{1,2})?$/.test(value.toString()) && BigInt(value.toFixed(2).replace(".", "")) <= maxCents);

/** The cash the drawer holds when it is opened: zero or more, with up to two decimals. */
export function parseOpeningAmount(value: unknown, currency: Currency): Result<Money, InvalidAmount> {
  const parsed = openingAmount.safeParse(value);
  return parsed.success ? ok({ amount: parsed.data, currency }) : err({ code: "INVALID_AMOUNT", message: "Invalid amount" });
}
