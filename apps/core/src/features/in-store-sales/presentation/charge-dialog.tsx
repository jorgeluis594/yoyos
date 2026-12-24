import { useId, useState, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import type { Money } from "@shared/money";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { formatCurrency } from "@core/app/format-currency";
import { closesOwnPopup } from "@core/src/features/customers/picker-composition";
import { maxInStorePayments } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import { checkRows, withRemainder, type ChargeState, type PaymentRow, type SaleMethod, type SaleMethodsState } from "@core/src/features/in-store-sales/presentation/charge-state";

/** One row for the whole total, with the first cash method or the first of the list. */
export function firstRows(methods: SaleMethodsState, total: Money): readonly PaymentRow[] {
  const list = methods.kind === "ready" ? methods.methods : [];
  const method = list.find((item) => item.kind === "cash") ?? list[0];
  return [{ paymentMethodId: method?.id ?? null, amount: total.amount.toFixed(2), received: "", typed: false }];
}

export const isCashRow = (methods: SaleMethodsState) => (row: PaymentRow) =>
  methods.kind === "ready" && methods.methods.some((method) => method.id === row.paymentMethodId && method.kind === "cash");

function addedRows(rows: readonly PaymentRow[], methods: readonly SaleMethod[], total: Money) {
  const method = methods.find((item) => !rows.some((row) => row.paymentMethodId === item.id)) ?? methods[0];
  return withRemainder([...rows, { paymentMethodId: method?.id ?? null, amount: "", received: "", typed: false }], total);
}

/** Enter never confirms a charge: only **Confirmar cobro** does, so a reader can never charge. */
const holdEnter = (event: KeyboardEvent) => { if (event.key === "Enter" && (event.target instanceof HTMLInputElement || (event.target as HTMLElement).dataset.confirm)) event.preventDefault(); };

export function ChargeDialog({ branchName = null, total, rows, onRows, methods, step, notice, scanNotice, voucher, blocked, onConfirm, onCheckAgain, onClose }: Readonly<{
  /** The dialog names the branch that charges: a delivered sale cannot be moved. */
  branchName?: string | null;
  total: Money;
  rows: readonly PaymentRow[];
  onRows: (rows: readonly PaymentRow[]) => void;
  methods: SaleMethodsState;
  step: ChargeState["step"];
  notice: string | null;
  scanNotice: string | null;
  /** «Comprobante», over the payments. */
  voucher: ReactNode;
  /** Something other than the payments keeps the sale from being charged. */
  blocked: boolean;
  onConfirm: () => void;
  onCheckAgain: () => void;
  onClose: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const id = useId();
  // The dialog traps outside clicks, so the lists open inside it.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const money = (amount: number) => formatCurrency(amount, total.currency, i18n.language);
  const cash = isCashRow(methods);
  const check = checkRows(rows, total, cash);
  const busy = step === "charging" || step === "verifying" || step === "unverified" || step === "issuing";
  const list = methods.kind === "ready" ? methods.methods : [];
  const items = list.map((method) => ({ value: method.id, label: method.name }));
  const change = (index: number, patch: Partial<PaymentRow>) => onRows(withRemainder(rows.map((row, at) => at === index ? { ...row, ...patch } : row), total));
  const known = (id: string | null) => list.some((method) => method.id === id) ? id! : "";

  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent ref={setContent} aria-describedby={undefined} closeLabel={busy ? undefined : t("inStoreSale.charge.close")} onKeyDown={holdEnter}
      onOpenAutoFocus={(event) => { event.preventDefault(); (event.target as HTMLElement).focus(); }}
      onEscapeKeyDown={(event) => { if (closesOwnPopup(event.target)) event.preventDefault(); }}
      className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
      <SelectPortalContainer.Provider value={content}>
        <DialogHeader><DialogTitle>{branchName ? t("saleBranch.chargeIn", { branch: branchName }) : t("inStoreSale.charge.title", { total: money(total.amount) })}</DialogTitle></DialogHeader>
        {branchName && <p className="text-2xl font-semibold tabular-nums">{money(total.amount)}</p>}
        {scanNotice && <Alert><AlertDescription>{scanNotice}</AlertDescription></Alert>}
        {notice && <Alert variant="destructive"><AlertDescription>{notice}</AlertDescription></Alert>}
        {voucher}
        {methods.kind === "loading" && <p role="status">{t("inStoreSale.charge.loadingMethods")}</p>}
        {methods.kind === "unavailable" && <div className="grid justify-items-start gap-2">
          <p role="alert">{t("inStoreSale.charge.methodsFailed")}</p>
          <Button type="button" variant="outline" onClick={methods.retry}>{t("inStoreSale.charge.retryMethods")}</Button>
        </div>}
        {methods.kind === "ready" && <fieldset className="flex flex-col gap-4" disabled={busy}>
          <legend className="mb-2 font-medium">{t("inStoreSale.charge.payment")}</legend>
          {rows.map((row, index) => {
            const checked = check.rows[index]!;
            const invalid = row.typed && checked.amount === null;
            return <div key={index} data-row={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
              <Field>
                <FieldLabel>{t("inStoreSale.charge.method")}</FieldLabel>
                <Select items={items} value={known(row.paymentMethodId)} onValueChange={(paymentMethodId) => change(index, { paymentMethodId: String(paymentMethodId), received: "" })} disabled={busy}>
                  <SelectTrigger className="w-full" aria-label={t("inStoreSale.charge.method")}><SelectValue placeholder={t("inStoreSale.charge.selectMethod")} /></SelectTrigger>
                  <SelectContent>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field invalid={invalid}>
                <FieldLabel htmlFor={`${id}-amount-${index}`}>{t("inStoreSale.charge.amount")}</FieldLabel>
                <Input id={`${id}-amount-${index}`} name="amount" inputMode="decimal" className="tabular-nums" value={row.amount} aria-invalid={invalid || undefined}
                  onChange={(event) => change(index, { amount: event.target.value, typed: true })} />
                {invalid && <FieldError>{t("inStoreSale.charge.invalidAmount")}</FieldError>}
              </Field>
              {rows.length > 1 ? <Button type="button" variant="ghost" size="icon" className="mt-6 min-h-touch min-w-touch" aria-label={t("inStoreSale.charge.removeRow")}
                onClick={() => onRows(withRemainder(rows.filter((_, at) => at !== index), total))}><Trash2 aria-hidden="true" /></Button> : <span />}
              {cash(row) && <Field invalid={checked.shortReceived} className="col-span-2">
                <FieldLabel htmlFor={`${id}-received-${index}`}>{t("inStoreSale.charge.received")}</FieldLabel>
                <Input id={`${id}-received-${index}`} name="received" inputMode="decimal" className="tabular-nums" value={row.received} aria-invalid={checked.shortReceived || undefined}
                  onChange={(event) => change(index, { received: event.target.value })} />
                {checked.shortReceived && <FieldError>{t("inStoreSale.charge.shortReceived", { amount: money(checked.amount ?? 0) })}</FieldError>}
              </Field>}
            </div>;
          })}
          <Button type="button" variant="outline" className="w-fit" disabled={rows.length >= maxInStorePayments}
            onClick={() => onRows(addedRows(rows, list, total))}>{t("inStoreSale.charge.addRow")}</Button>
        </fieldset>}
        {methods.kind === "ready" && check.missing !== 0 && <p role="status" className="text-destructive">
          {t(check.missing > 0 ? "inStoreSale.charge.missing" : "inStoreSale.charge.over", { amount: money(Math.abs(check.missing)) })}</p>}
        {check.change !== null && <p role="status" className="text-lg font-semibold tabular-nums">{t("inStoreSale.charge.change", { amount: money(check.change.amount) })}</p>}
        {(step === "verifying" || step === "unverified") && <p role="status">{t(step === "verifying" ? "inStoreSale.charge.verifying" : "inStoreSale.charge.unverified")}</p>}
        {step === "unverified"
          ? <Button type="button" className="min-h-control" onClick={onCheckAgain}>{t("inStoreSale.charge.checkAgain")}</Button>
          : <Button type="button" data-confirm="true" className="min-h-control" disabled={busy || blocked || methods.kind !== "ready" || !check.valid} onClick={onConfirm}>
            {t(step === "charging" ? "inStoreSale.charge.charging" : step === "issuing" ? "inStoreSale.charge.issuing" : "inStoreSale.charge.confirm")}</Button>}
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}
