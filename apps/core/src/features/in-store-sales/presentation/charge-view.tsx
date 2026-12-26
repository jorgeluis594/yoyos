import { useEffect, useId, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Banknote, CreditCard, Landmark, Plus, Smartphone, Trash2, type LucideIcon } from "lucide-react";
import type { Money } from "@shared/money";
import type { PaymentMethodKind } from "@shared/payment-methods";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";
import { formatCurrency } from "@core/app/format-currency";
import { cn } from "@core/app/lib/utils";
import { maxInStorePayments } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import { quickCashAmounts } from "@core/src/features/in-store-sales/presentation/cash-amounts";
import { addedRows, isCashRow, typedAmount, withoutRow, withRemainder, type ChargeState, type PaymentRow, type RowsCheck, type SaleMethodsState } from "@core/src/features/in-store-sales/presentation/charge-state";
import { choiceClass } from "@core/src/features/in-store-sales/presentation/choice-class";

const icons: Readonly<Record<PaymentMethodKind, LucideIcon>> = { cash: Banknote, digital_wallet: Smartphone, card: CreditCard, bank_transfer: Landmark };

/** The charge, in the place of the catalog: how it is paid, what was received and the voucher. */
export function ChargeView({ branchName, total, rows, check, onRows, methods, methodsNotice, step, voucher }: Readonly<{
  /** The branch that charges is named: a delivered sale cannot be moved. */
  branchName: string | null;
  total: Money;
  rows: readonly PaymentRow[];
  check: RowsCheck;
  onRows: (rows: readonly PaymentRow[]) => void;
  methods: SaleMethodsState;
  /** Beside the methods: there is no cash one. */
  methodsNotice: ReactNode;
  step: ChargeState["step"];
  /** «Comprobante», under the payments. */
  voucher: ReactNode;
}>) {
  const { t, i18n } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  // On a touch screen the keyboard would cover the amounts to tap.
  useEffect(() => {
    const received = window.matchMedia?.("(pointer: coarse)").matches ? null : root.current?.querySelector<HTMLElement>('input[name="received"]');
    (received ?? root.current)?.focus();
  }, []);
  const money = (amount: number) => formatCurrency(amount, total.currency, i18n.language);
  // What was typed wrong says so in its own field; a row nobody typed is only empty because the others took the whole total.
  const emptyAmount = check.missing === 0 && rows.some((row, index) => !row.typed && check.rows[index]!.amount === null);
  const list = methods.kind === "ready" ? methods.methods : [];
  const cash = isCashRow(methods);
  const change = (index: number, patch: Partial<PaymentRow>) => onRows(withRemainder(rows.map((row, at) => at === index ? { ...row, ...patch } : row), total));

  return <div ref={root} tabIndex={-1} className="min-h-0 flex-1 overflow-y-auto px-4 py-6 outline-none md:py-8">
    <div className="mx-auto flex max-w-180 flex-col gap-6">
      <h2 className={branchName ? "text-lg font-semibold" : "sr-only"}>{branchName ? t("saleBranch.chargeIn", { branch: branchName }) : t("inStoreSale.charge.title", { total: money(total.amount) })}</h2>
      {(step === "verifying" || step === "unverified") && <p role="status" className="font-medium">{t(step === "verifying" ? "inStoreSale.charge.verifying" : "inStoreSale.charge.unverified")}</p>}
      {methods.kind === "loading" && <p role="status">{t("inStoreSale.charge.loadingMethods")}</p>}
      {methods.kind === "unavailable" && <div className="grid justify-items-start gap-2">
        <p role="alert">{t("inStoreSale.charge.methodsFailed")}</p>
        <Button type="button" variant="outline" className="min-h-touch" onClick={methods.retry}>{t("inStoreSale.charge.retryMethods")}</Button>
      </div>}
      {methods.kind === "ready" && <fieldset className="flex min-w-0 flex-col gap-6" disabled={step !== "selling"}>
        <legend className="sr-only">{t("inStoreSale.charge.payment")}</legend>
        {rows.map((row, index) => <div key={index} data-row={index} className={cn("flex min-w-0 flex-col gap-5", rows.length > 1 && "border-b pb-6")}>
          <div className="flex flex-col gap-2">
            <div className="flex min-h-6 items-center justify-between gap-3">
              <p id={`method-${index}`} className="font-medium">{t("inStoreSale.charge.method")}</p>
              {rows.length > 1 && <Button type="button" variant="ghost" size="icon" className="-my-3 min-h-touch min-w-touch" aria-label={t("inStoreSale.charge.removeRow")}
                onClick={() => onRows(withoutRow(rows, index, total))}><Trash2 aria-hidden="true" /></Button>}
            </div>
            <ToggleGroup type="single" aria-labelledby={`method-${index}`} disabled={step !== "selling"} className="grid w-full grid-cols-2 gap-2.5 sm:grid-cols-4"
              value={list.some((method) => method.id === row.paymentMethodId) ? row.paymentMethodId! : ""}
              onValueChange={(paymentMethodId) => { if (paymentMethodId) change(index, { paymentMethodId, received: "" }); }}>
              {list.map((method) => {
                const Icon = icons[method.kind];
                return <ToggleGroupItem key={method.id} value={method.id} className={cn(choiceClass, "h-auto min-h-19 min-w-0 flex-col gap-1.5 rounded-md py-2 text-[0.9375rem] whitespace-normal")}>
                  <Icon aria-hidden="true" className="size-5" /><span className="line-clamp-2 max-w-full break-words">{method.name}</span></ToggleGroupItem>;
              })}
            </ToggleGroup>
          </div>
          {index === 0 && methodsNotice}
          {rows.length > 1 && <Amount value={row.typed ? row.amount : inLanguage(row.amount, i18n.language)} invalid={row.typed && check.rows[index]!.amount === null} onAmount={(amount) => change(index, { amount, typed: true })} />}
          {cash(row) && <Received row={row} total={total} shortReceived={check.rows[index]!.shortReceived} onReceived={(received) => change(index, { received })} />}
        </div>)}
        {check.missing !== 0 && <p role="status" className="text-destructive">{t(check.missing > 0 ? "inStoreSale.charge.missing" : "inStoreSale.charge.over", { amount: money(Math.abs(check.missing)) })}</p>}
        {emptyAmount && <p role="status" className="text-destructive">{t("inStoreSale.charge.emptyAmount")}</p>}
        {check.change !== null && <p role="status" className="-mt-3 flex min-h-16 flex-wrap items-center justify-between gap-x-4 rounded-md bg-[var(--success-surface)] px-4 text-[var(--success)]">
          <span className="text-lg">{t("inStoreSale.charge.change")}</span>{" "}<span className="text-[2rem] leading-10 font-semibold tabular-nums">{money(check.change.amount)}</span></p>}
        <Button type="button" variant="link" className="-my-2 min-h-touch w-fit gap-2 px-2 text-[0.9375rem]" disabled={rows.length >= maxInStorePayments}
          onClick={() => onRows(addedRows(rows, list, total))}><Plus aria-hidden="true" />{t("inStoreSale.charge.addRow")}</Button>
      </fieldset>}
      {voucher}
    </div>
  </div>;
}

/** An amount the screen writes, «59.00» or «59,00», as the language writes it. Typed ones stay as typed: both signs are read. */
const inLanguage = (amount: string, language: string) => language === "pt" ? amount.replace(".", ",") : amount;

function Amount({ value, invalid, onAmount }: Readonly<{ value: string; invalid: boolean; onAmount: (amount: string) => void }>) {
  const { t } = useTranslation();
  const id = useId();
  return <Field invalid={invalid}>
    <FieldLabel htmlFor={id}>{t("inStoreSale.charge.amount")}</FieldLabel>
    <Input id={id} name="amount" inputMode="decimal" autoComplete="off" className="h-touch bg-card tabular-nums sm:max-w-50 dark:bg-card" value={value} aria-invalid={invalid || undefined} onChange={(event) => onAmount(event.target.value)} />
    {invalid && <FieldError>{t("inStoreSale.charge.invalidAmount")}</FieldError>}
  </Field>;
}

/** What the customer handed over: typed, or tapped among the exact amount and the next bills. Left empty it is the exact amount. */
function Received({ row, total, shortReceived, onReceived }: Readonly<{ row: PaymentRow; total: Money; shortReceived: boolean; onReceived: (received: string) => void }>) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const amount = typedAmount(row.amount);
  const received = row.received.trim() === "" ? amount : typedAmount(row.received);
  const money = (value: number) => formatCurrency(value, total.currency, i18n.language);
  // «S/», without the amount.
  const symbol = money(0).replace(/[\d.,\s]/g, "");
  const letters = symbol.replace(/[^A-Z]/g, "").length;
  const bills = quickCashAmounts(amount ?? 0, total.currency);
  const quick = (label: string, value: number | null, onClick: () => void) => <Button key={label} type="button" variant="outline" aria-pressed={value !== null && received === value}
    className="h-16 min-w-0 border-input bg-card px-1 text-[1.0625rem] font-semibold tabular-nums aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-accent-foreground aria-pressed:ring-1 aria-pressed:ring-primary aria-pressed:ring-inset dark:bg-card dark:aria-pressed:bg-accent dark:aria-pressed:hover:bg-accent" onClick={onClick}>{label}</Button>;
  return <Field invalid={shortReceived}>
    <FieldLabel htmlFor={id} className="text-base">{t("inStoreSale.charge.received")}</FieldLabel>
    <div className="flex flex-col gap-2.5 lg:flex-row">
      <div className="relative w-full shrink-0 lg:w-50">
        <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-[1.625rem] font-semibold">{symbol}</span>
        <Input id={id} name="received" inputMode="decimal" autoComplete="off" className="h-16 bg-card pr-3 text-[1.625rem] font-semibold tabular-nums focus-visible:border-primary dark:bg-card"
          style={{ paddingLeft: `${1.5 + letters * 1.1 + (symbol.length - letters) * 0.65}rem` }} placeholder={inLanguage(row.amount, i18n.language)} value={row.received} aria-invalid={shortReceived || undefined} onChange={(event) => onReceived(event.target.value)} />
      </div>
      {/* Four do not fit in one row of a phone: two and two, never one alone. */}
      <div className={cn("grid min-w-0 flex-1 gap-2.5", bills.length === 3 ? "grid-cols-2 sm:grid-cols-4" : "auto-cols-fr grid-flow-col")}>
        {quick(t("inStoreSale.charge.exact"), amount, () => onReceived(""))}
        {bills.map((value) => quick(money(value).replace(/[.,]00$/, ""), value, () => onReceived(inLanguage(value.toFixed(2), i18n.language))))}
      </div>
    </div>
    {shortReceived && <FieldError>{t("inStoreSale.charge.shortReceived", { amount: money(amount ?? 0) })}</FieldError>}
  </Field>;
}
