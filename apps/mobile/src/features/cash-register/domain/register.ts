import type { Money } from "@shared/money";

export type Expense = Readonly<{ id: string; amount: Money; motive: string; recordedByName: string; recordedAt: string;
  voided: Readonly<{ byName: string; at: string }> | null }>;

export type ShiftSummary = Readonly<{
  salesCount: number;
  soldAmount: Money;
  byMethod: readonly Readonly<{ paymentMethodId: string | null; name: string | null; kind: "digital_wallet" | "bank_transfer" | "cash" | "card"; amount: Money }>[];
  cash: Readonly<{ opening: Money; received: Money; expenses: Money; expected: Money }>;
  expenses: readonly Expense[];
  bySeller: readonly Readonly<{ userId: string; name: string; salesCount: number; amount: Money }>[];
}>;

export type OpenShift = Readonly<{ id: string; openingAmount: Money; openedAt: string; openedByName: string }>;

export type RegisterState = Readonly<{ status: "closed" }> | Readonly<{ status: "open"; shift: OpenShift; summary: ShiftSummary }>;

export type ClosedShift = Readonly<{ id: string; openedAt: string; openedByName: string; closedAt: string; closedByName: string;
  countedAmount: Money; difference: Money; summary: ShiftSummary }>;

export type ShiftListItem = Readonly<{ id: string; branch: Readonly<{ id: string; name: string }>; openedAt: string; openedByName: string;
  closedAt: string; closedByName: string; soldAmount: Money; difference: Money }>;

export type ShiftPage = Readonly<{ page: number; total: number; pageSize: number; shifts: readonly ShiftListItem[] }>;

/** Why core refused a register request, with what the screen says about it. */
export type RegisterRefusal =
  | Readonly<{ code: "SHIFT_ALREADY_OPEN"; openedByName: string; openedAt: string; openingAmount: Money }>
  | Readonly<{ code: "EXPECTED_CASH_CHANGED"; expectedCash: Money }>
  | Readonly<{ code: "SHIFT_ALREADY_CLOSED"; closedByName?: string | undefined }>
  | Readonly<{ code: "INVALID_REQUEST" | "INVALID_AMOUNT" | "INVALID_EXPENSE" | "SHIFT_NOT_FOUND" | "SHIFT_CLOSED" | "EXPENSE_NOT_FOUND" | "EXPENSE_ID_CONFLICT"
      | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "BRANCH_NOT_ALLOWED" | "BRANCH_REQUIRED" }>;

export const isBranchRefusal = (refusal: RegisterRefusal) => refusal.code === "BRANCH_NOT_ALLOWED" || refusal.code === "BRANCH_REQUIRED";
