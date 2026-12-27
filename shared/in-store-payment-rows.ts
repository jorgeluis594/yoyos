import { add, subtract, type Currency, type Money } from "@shared/money";
import type { PaymentMethodKind } from "@shared/payment-methods";

/** The company's payment methods as the sale screen reads them: loading and unreadable are states of their own. */
export type SaleMethod = Readonly<{ id: string; name: string; kind: PaymentMethodKind }>;
export type SaleMethodsState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unavailable"; retry: () => void }>
  | Readonly<{ kind: "ready"; methods: readonly SaleMethod[] }>;

export type PaymentRow = Readonly<{ paymentMethodId: string | null; amount: string; received: string; typed: boolean }>;

/** One row for the whole total, with the first cash method or the first of the list. */
export function firstRows(methods: SaleMethodsState, total: Money): readonly PaymentRow[] {
  const list = methods.kind === "ready" ? methods.methods : [];
  const method = list.find((item) => item.kind === "cash") ?? list[0];
  return [{ paymentMethodId: method?.id ?? null, amount: total.amount.toFixed(2), received: "", typed: false }];
}

export const isCashRow = (methods: SaleMethodsState) => (row: PaymentRow) =>
  methods.kind === "ready" && methods.methods.some((method) => method.id === row.paymentMethodId && method.kind === "cash");

/** **Agregar otro medio**: a row with the next method not used yet, for what is left. */
export function addedRows(rows: readonly PaymentRow[], methods: readonly SaleMethod[], total: Money): readonly PaymentRow[] {
  const method = methods.find((item) => !rows.some((row) => row.paymentMethodId === item.id)) ?? methods[0];
  return withRemainder([...rows, { paymentMethodId: method?.id ?? null, amount: "", received: "", typed: false }], total);
}

/** The only row left pays the whole total: its amount is not on screen to be corrected. */
export function withoutRow(rows: readonly PaymentRow[], index: number, total: Money): readonly PaymentRow[] {
  const left = rows.filter((_, at) => at !== index);
  return withRemainder(left.length === 1 ? left.map((row) => ({ ...row, typed: false })) : left, total);
}

/** Money as typed, with a point or a comma: more than 0 with up to two decimals, otherwise `null`. */
export function typedAmount(text: string): number | null {
  const value = /^\d{1,9}([.,]\d{1,2})?$/.test(text.trim()) ? Number(text.trim().replace(",", ".")) : 0;
  return value > 0 ? value : null;
}

const sum = (amounts: readonly number[], currency: Money["currency"]) => amounts.reduce<Money>((total, amount) => {
  const added = add({ amount, currency })(total);
  return added.success ? added.data : total;
}, { amount: 0, currency });

function difference(left: number, right: number, currency: Money["currency"]): number {
  const result = subtract({ amount: right, currency })({ amount: left, currency });
  return result.success ? result.data.amount : 0;
}

/** The last row nobody typed takes what the others leave. */
export function withRemainder(rows: readonly PaymentRow[], total: Money): readonly PaymentRow[] {
  return remainderIn(rows, rows.findLastIndex((row) => !row.typed), total);
}

function remainderIn(rows: readonly PaymentRow[], taker: number, total: Money): readonly PaymentRow[] {
  if (taker < 0) return rows;
  const left = difference(total.amount, sum(rows.flatMap((row, index) => index === taker ? [] : typedAmount(row.amount) ?? []), total.currency).amount, total.currency);
  return rows.map((row, index) => index === taker ? { ...row, amount: left > 0 ? left.toFixed(2) : "" } : row);
}

/** The payment rows once touched, with the total they were last fitted to. */
export type EditedRows = Readonly<{ rows: readonly PaymentRow[]; total: Money }>;

/** The rows for the total of now. A changed one goes to the row that already had the rest, so no old amount nobody typed is charged; typed ones stay. */
export function rowsFor({ rows, total: fitted }: EditedRows, total: Money): readonly PaymentRow[] {
  if (fitted.amount === total.amount) return rows;
  const taker = rows.findLastIndex((row) => !row.typed && row.amount !== "");
  return taker < 0 ? withRemainder(rows, total) : remainderIn(rows, taker, total);
}

export type RowsCheck = Readonly<{
  /** Positive: still to be paid. Negative: paid over. */
  missing: number;
  /** Per row: the amount, and «Recibido» when it does not cover it. */
  rows: readonly Readonly<{ amount: number | null; received: number | null; shortReceived: boolean }>[];
  change: Money | null;
  valid: boolean;
}>;

/** `cash` says which rows are paid in cash; «Recibido» left empty counts as the exact amount. */
export function checkRows(rows: readonly PaymentRow[], total: Money, cash: (row: PaymentRow) => boolean): RowsCheck {
  const checked = rows.map((row) => {
    const amount = typedAmount(row.amount);
    const received = cash(row) && row.received.trim() !== "" ? typedAmount(row.received) : amount;
    return { amount, received, shortReceived: cash(row) && row.received.trim() !== "" && amount !== null && (received === null || received < amount) };
  });
  const missing = difference(total.amount, sum(checked.flatMap((row) => row.amount ?? []), total.currency).amount, total.currency);
  const changes = checked.flatMap((row, index) => cash(rows[index]!) && row.amount !== null && row.received !== null && !row.shortReceived
    ? difference(row.received, row.amount, total.currency) : []);
  return { missing, rows: checked, change: changes.length > 0 ? sum(changes, total.currency) : null,
    valid: missing === 0 && rows.every((row) => row.paymentMethodId !== null) && checked.every((row) => row.amount !== null && !row.shortReceived) };
}

/** The bills in use, from the smallest one worth offering. */
const bills: Readonly<Record<Currency, readonly number[]>> = {
  PEN: [10, 20, 50, 100, 200], USD: [5, 10, 20, 50, 100], BRL: [5, 10, 20, 50, 100, 200],
  COP: [5_000, 10_000, 20_000, 50_000, 100_000], ARS: [1_000, 2_000, 10_000, 20_000], CLP: [1_000, 2_000, 5_000, 10_000, 20_000],
};
const offered = 3;
/** 20 or 200: nobody rounds up to a multiple of them, they are only given as one bill. */
const givenAlone = (bill: number) => String(bill).startsWith("2");

/** What a customer is likely to hand over for this amount: the next round amounts and the next single bills, lowest first. */
export function quickCashAmounts(amount: number, currency: Currency): readonly number[] {
  if (amount <= 0) return [];
  const rounded = bills[currency].filter((bill) => !givenAlone(bill)).map((bill) => Math.ceil(amount / bill) * bill);
  const likely = [...rounded, ...bills[currency]].filter((value) => value > amount);
  return [...new Set(likely)].sort((a, b) => a - b).slice(0, offered);
}
