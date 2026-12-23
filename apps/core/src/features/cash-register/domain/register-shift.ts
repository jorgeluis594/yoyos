import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import type { RegisterShiftId } from "@core/src/features/orders/domain/order";
import type { ShiftSummary } from "@core/src/features/cash-register/domain/shift-summary";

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

/** An amount of the drawer that may be below zero: expected cash and the difference. */
export type SignedMoney = Money;

/** A shift that was counted: its summary and names are frozen and nothing recomputes them. */
export type ClosedShift = Readonly<Omit<OpenShift, "status"> & {
  status: "closed"; closedAt: Date; closedByUserId: UserId; countedAmount: Money; expectedCash: SignedMoney; difference: SignedMoney;
  openedByName: string; closedByName: string; summary: ShiftSummary;
}>;

export type RegisterShift = OpenShift | ClosedShift;

const signedAmount = z.number().finite().refine((value) => /^-?\d+(?:\.\d{1,2})?$/.test(value.toString()) && Math.abs(Math.round(value * 100)) <= Number(maxCents));

/** The expected cash the person saw, which may be negative. */
export function parseExpectedCash(value: unknown, currency: Currency): Result<SignedMoney, InvalidAmount> {
  const parsed = signedAmount.safeParse(value);
  return parsed.success ? ok({ amount: parsed.data, currency }) : err({ code: "INVALID_AMOUNT", message: "Invalid amount" });
}
