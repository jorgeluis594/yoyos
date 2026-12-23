import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Currency } from "@shared/money";
import { salesTimeZone } from "@shared/orders-date";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ErrorState } from "@core/app/components/ui/error-state";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { TextLink } from "@core/app/components/ui/text-link";
import { formatCurrency } from "@core/app/format-currency";
import { ChargeDialog, firstRows, isCashRow } from "@core/src/features/in-store-sales/presentation/charge-dialog";
import { chargeReducer, checkRows, initialCharge, newAttempt, typedAmount, type PaymentRow, type SaleMethodsState } from "@core/src/features/in-store-sales/presentation/charge-state";
import { chargeRequest, findCodeRequest, verifySale, type CodeLookup } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { SaleLines } from "@core/src/features/in-store-sales/presentation/sale-lines";
import { limitReached, saleReducer, totalOf, type SaleAction, type SaleLine } from "@core/src/features/in-store-sales/presentation/sale-state";
import type { ChargedSaleJson, ChargeErrorJson, ChargeRequest, SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";
import { createScanQueue, useScanner } from "@core/src/features/in-store-sales/presentation/use-scanner";
import { VariantSearch } from "@core/src/features/in-store-sales/presentation/variant-search";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";

export type RegisterState = Readonly<{ kind: "open"; shiftId: string }> | Readonly<{ kind: "closed" }> | Readonly<{ kind: "unavailable" }>;
export type InStoreSaleScreenProps = Readonly<{
  register: RegisterState;
  /** The person charging, who is also the seller. */
  person: Readonly<{ id: string; name: string }>;
  currency: Currency;
  /** Whether the person may configure the payment methods; otherwise the notice says whom to ask. */
  canConfigure: boolean;
  links: Readonly<{ paymentSettings: string; orders: string }>;
  /** The register's opening form and the company's method list belong to other features: the route connects them. */
  openRegisterForm: (handlers: OpeningHandlers) => ReactNode;
  /** Reads the register again without ever taking the sale off the screen; `true` when it could be read. */
  reloadRegister: () => Promise<boolean>;
  readPaymentMethods: PaymentMethodsReader;
}>;

/** Who opened the register first, when and with how much. */
export type OpenedByOther = Readonly<{ openedByName: string; openedAt: string; openingAmount: Readonly<{ amount: number; currency: string }> }>;
export type OpeningHandlers = Readonly<{ onOpened: () => void; onAlreadyOpen: (details: OpenedByOther) => void;
  /** Reads the register again; `true` says it was read, so a form that is still there opened nothing. */
  onInDoubt: () => Promise<boolean> }>;
export type PaymentMethodsReader = () => Promise<Exclude<SaleMethodsState, { kind: "unavailable" }> | Readonly<{ kind: "unavailable" }>>;

/** The methods list, read again when the window regains focus: they are configured in another tab. */
function useSaleMethods(read: PaymentMethodsReader): readonly [SaleMethodsState, () => void] {
  const [state, setState] = useState<Awaited<ReturnType<PaymentMethodsReader>>>({ kind: "loading" });
  const load = useCallback(() => void read().then((next) => setState((previous) =>
    // A failed re-read keeps the list that was already there.
    next.kind === "unavailable" && previous.kind === "ready" ? previous : next)), [read]);
  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  return [useMemo(() => state.kind === "unavailable" ? { kind: "unavailable", retry: () => { setState({ kind: "loading" }); load(); } } : state, [state, load]), load];
}

const clock = () => Date.now();

export function InStoreSaleScreen({ register, person, currency, canConfigure, links, openRegisterForm, reloadRegister, readPaymentMethods }: InStoreSaleScreenProps) {
  const { t, i18n } = useTranslation();
  const [lines, setLines] = useState<readonly SaleLine[]>([]);
  /** The lines as they are now: what a scan resolves against can be older than the last change. */
  const current = useRef(lines);
  const dispatchSale = useCallback((action: SaleAction) => setLines((current.current = saleReducer(current.current, action))), []);
  /** The quantity field focused when a burst began, and what its line had before the burst's keys changed it. */
  const burst = useRef<{ variantId: string; before: number | null } | null>(null);
  const [charge, dispatch] = useReducer(chargeReducer, initialCharge);
  const [methods, reloadMethods] = useSaleMethods(readPaymentMethods);
  /** **Cobrar** was tapped: the dialog opens once no scan is left to resolve. */
  const [chargeRequested, setChargeRequested] = useState(false);
  /** The payment rows once touched; before that, one row for the current total. */
  const [editedRows, setRows] = useState<readonly PaymentRow[] | null>(null);
  const [pending, setPending] = useState(0);
  /** What the scans that added nothing have to say; one does not replace another. */
  const [scanSaid, setScanSaid] = useState<readonly string[]>([]);
  const [blockedScan, setBlockedScan] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refusedShift, setRefusedShift] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const money = (amount: number) => formatCurrency(amount, currency, i18n.language);
  const total = totalOf(lines, currency);
  const shiftId = register.kind === "open" && register.shiftId !== refusedShift ? register.shiftId : null;
  const closed = register.kind === "closed" || (register.kind === "open" && !shiftId);
  const inDoubt = charge.step === "charging" || charge.step === "verifying" || charge.step === "unverified";
  const guard = useUnsavedChangesGuard({ dirty: lines.length > 0, inDoubt });
  const formOverSale = closed && lines.length > 0;
  const rows = chargeRequested && pending === 0 && lines.length > 0 ? editedRows ?? firstRows(methods, total) : null;
  // A sale recorded while the leave question waited is shown: there is nothing left to discard.
  const leaving = guard.blocked && charge.step !== "charged";
  useEffect(() => { if (guard.blocked && charge.step === "charged") guard.stay(); }, [guard, charge.step]);
  const dialogOpen = rows !== null || formOverSale || leaving;
  // A register that could not be read is never shown as closed; a sale already on screen stays.
  const registerUnread = register.kind === "unavailable";
  const hasSale = !registerUnread || lines.length > 0;

  // Not on a touch screen, where the keyboard would cover the total and **Cobrar**.
  const focusSearch = useCallback(() => { if (!window.matchMedia?.("(pointer: coarse)").matches) searchRef.current?.focus(); }, []);
  const hasSearch = !closed || lines.length > 0;
  const saleNumber = charge.step === "charged" ? charge.sale.number : null;
  useEffect(() => { if (hasSearch && !dialogOpen) focusSearch(); }, [hasSearch, dialogOpen, saleNumber, focusSearch]);

  const editSale = (action: SaleAction) => {
    setNotice(null);
    const typed = burst.current;
    if (action.type === "quantity" && typed?.variantId === action.variantId)
      typed.before ??= current.current.find((line) => line.variant.variantId === action.variantId)?.quantity ?? null;
    dispatchSale(action);
    // With no products left there is nothing to charge: a **Cobrar** still waiting for a scan is forgotten.
    if (current.current.length === 0) setChargeRequested(false);
  };
  const addVariant = (variant: SaleVariantJson) => {
    // The first product of the next sale takes the last one's number and change away.
    dispatch({ type: "new_sale_started" });
    editSale({ type: "add", variant });
    focusSearch();
  };

  /** A product that did not get in: a **Cobrar** that was waiting for it does not open, so it cannot leave uncharged unseen. */
  const addedNothing = (said: string) => {
    setScanSaid((all) => [...all, said]);
    setChargeRequested(false);
    focusSearch();
  };
  const found = (code: string, lookup: CodeLookup) => {
    if (lookup.kind === "failed") return addedNothing(t("inStoreSale.scan.failed", { code }));
    if (!lookup.match) return addedNothing(t("inStoreSale.scan.unknownCode", { code }));
    if (lookup.match.status === "deactivated") return addedNothing(t("inStoreSale.scan.deactivated", { name: lookup.match.name }));
    add(lookup.match.variant);
  };
  const add = (variant: SaleVariantJson) => {
    const limit = limitReached(current.current, variant.variantId);
    if (limit === "lines") return addedNothing(t("inStoreSale.scan.maxLines", { name: variant.productName, max: maxOrderLines }));
    if (limit === "quantity") return addedNothing(t("inStoreSale.scan.maxQuantity", { name: variant.productName, max: maxOrderLineQuantity }));
    addVariant(variant);
  };
  // Created by the first scan. `found` only reaches setters and refs, so that render's one stays good for the queue's whole life.
  const queue = useRef<((code: string) => void) | null>(null);
  // A new scan or pick clears what was said, unless an earlier one is still being looked up.
  const clearSaid = () => { if (pending === 0) setScanSaid([]); };
  const enqueue = (code: string) => {
    clearSaid();
    (queue.current ??= createScanQueue(findCodeRequest, found, setPending))(code);
  };
  const pick = (variant: SaleVariantJson) => {
    clearSaid();
    add(variant);
  };

  useScanner((code) => {
    // With a window over the sale a scan adds nothing; the screen says which one to close.
    if (dialogOpen || closed) { setBlockedScan(true); return; }
    if (hasSale) enqueue(code);
  }, () => {
    // A closed select changes by typing, and a quantity field takes the first digits of a numeric code: put both back.
    const before = editedRows;
    const focused = document.activeElement;
    const variantId = focused instanceof HTMLInputElement ? focused.closest<HTMLElement>("li[data-variant]")?.dataset.variant : undefined;
    const typed = burst.current = variantId ? { variantId, before: null } : null;
    return () => {
      burst.current = null;
      if (typed && typed.before !== null) dispatchSale({ type: "quantity", variantId: typed.variantId, quantity: typed.before });
      setRows(before);
    };
  });

  const openCharge = () => {
    setNotice(null);
    setBlockedScan(false);
    dispatch({ type: "open", attempt: newAttempt() });
    setRows(null);
    setChargeRequested(true);
  };
  const closeCharge = () => { setChargeRequested(false); setRows(null); };
  const dismissCharge = () => { closeCharge(); setNotice(null); setBlockedScan(false); };

  const recorded = (sale: ChargedSaleJson) => {
    dispatch({ type: "recorded", sale });
    dispatchSale({ type: "clear" });
    dismissCharge();
  };

  /** Nothing was recorded: what each refusal does to the sale and to the dialog. */
  const refused = (error: ChargeErrorJson) => {
    dispatch({ type: "not_recorded" });
    const close = (said: string | null) => { closeCharge(); setNotice(said); };
    switch (error.code) {
      case "TOTAL_CHANGED":
        dispatchSale({ type: "repriced", lines: error.lines });
        return close(t("inStoreSale.refused.totalChanged", { total: money(error.total.amount) }));
      case "INSUFFICIENT_STOCK":
        dispatchSale({ type: "short", lines: error.lines });
        return close(error.lines.length > 0 ? null : t("inStoreSale.refused.stock"));
      case "VARIANT_NOT_FOUND":
        dispatchSale({ type: "unavailable", variantId: error.variantId });
        return close(t("inStoreSale.refused.variant"));
      case "REGISTER_CLOSED":
        setRefusedShift(shiftId);
        void reloadRegister();
        return close(null);
      case "PAYMENT_METHOD_NOT_FOUND":
        reloadMethods();
        setRows(rows?.map((row) => row.paymentMethodId === error.paymentMethodId ? { ...row, paymentMethodId: null } : row) ?? null);
        return setNotice(t("inStoreSale.refused.method"));
      case "SELLER_NOT_ACTIVE": return setNotice(t("inStoreSale.refused.seller", { name: person.name }));
      default: return setNotice(t("inStoreSale.refused.invalid"));
    }
  };

  const verify = async (orderId: string, sentAt: number) => {
    const verification = await verifySale(orderId, sentAt);
    if (verification.kind === "recorded") { recorded(verification.sale); return; }
    if (verification.kind === "unverified") { dispatch({ type: "cannot_verify" }); return; }
    dispatch({ type: "not_recorded" });
    closeCharge();
    setNotice(t("inStoreSale.refused.notRecorded"));
  };

  const confirm = async () => {
    if (charge.step !== "selling" || !charge.attempt || !rows || !shiftId) return;
    const check = checkRows(rows, total, isCashRow(methods));
    if (!check.valid) return;
    const { attempt } = charge;
    const [first, ...rest] = lines;
    if (!first) return;
    const request: ChargeRequest = { orderId: attempt.orderId, shiftId, sellerId: person.id, expectedTotal: total, voucher: { kind: "none" },
      items: [first, ...rest].map((line) => ({ variantId: line.variant.variantId, quantity: line.quantity })),
      payments: rows.map((row, index) => ({ paymentId: attempt.paymentIds[index]!, paymentMethodId: row.paymentMethodId!,
        amount: { amount: typedAmount(row.amount)!, currency } })) };
    const sentAt = clock();
    setNotice(null);
    setBlockedScan(false);
    dispatch({ type: "confirm", sent: { total, change: check.change, at: sentAt } });
    const outcome = await chargeRequest(request);
    if (outcome.kind === "charged") return recorded(outcome.sale);
    if (outcome.kind === "not_sent") { dispatch({ type: "not_recorded" }); setNotice(t("inStoreSale.charge.notSent")); return; }
    // An order id already used means an earlier attempt was recorded: read it.
    if (outcome.kind === "refused" && outcome.error.code !== "ORDER_ALREADY_EXISTS") return refused(outcome.error);
    dispatch({ type: "lost" });
    await verify(attempt.orderId, sentAt);
  };

  const checkAgain = () => {
    if (charge.step !== "unverified") return;
    dispatch({ type: "check_again" });
    void verify(charge.attempt.orderId, charge.sent.at);
  };

  const discard = () => {
    dispatchSale({ type: "clear" });
    dispatch({ type: "new_sale" });
    dismissCharge();
    guard.leave();
  };

  const opened = (details: OpenedByOther | null) => {
    setBlockedScan(false);
    if (details) setNotice(t("cashRegister.open.alreadyOpen", { name: details.openedByName,
      time: new Date(details.openedAt).toLocaleTimeString(i18n.language === "pt" ? "pt-BR" : "es-PE", { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone }),
      amount: formatCurrency(details.openingAmount.amount, details.openingAmount.currency, i18n.language) }));
    void reloadRegister();
  };
  const openForm = openRegisterForm({ onOpened: () => opened(null), onAlreadyOpen: opened, 
    onInDoubt: reloadRegister });
  const scanBlockedNotice = blockedScan ? t(rows !== null ? "inStoreSale.scan.closeCharge" : "inStoreSale.scan.closeWindow") : null;

  const noMethods = methods.kind === "ready" && methods.methods.length === 0;
  const noCash = methods.kind === "ready" && !noMethods && !methods.methods.some((method) => method.kind === "cash");
  const methodsNotice = noMethods || noCash ? <Alert><AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
    <span>{t(noMethods ? "inStoreSale.methods.empty" : "inStoreSale.methods.noCash")}</span>
    {canConfigure ? <TextLink href={links.paymentSettings} target="_blank" rel="noopener noreferrer">{t("inStoreSale.methods.configure")}</TextLink>
      : <span>{t("inStoreSale.methods.askAdmin")}</span>}
  </AlertDescription></Alert> : null;

  const retryRegister = <Button type="button" variant="outline" onClick={() => void reloadRegister()}>{t("inStoreSale.register.retry")}</Button>;
  let content;
  if (!hasSale) content = <ErrorState title={t("inStoreSale.register.unavailable")} action={retryRegister} />;
  else if (!hasSearch) content = <div className="mx-auto w-full max-w-sm">
    {blockedScan && <Alert className="mb-4"><AlertDescription>{t("inStoreSale.scan.closeWindow")}</AlertDescription></Alert>}
    {openForm}
  </div>;
  else content = <div className="flex flex-col gap-4">
    {registerUnread && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3"><span>{t("inStoreSale.register.unavailable")}</span>{retryRegister}</AlertDescription></Alert>}
    {methodsNotice}
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="min-w-0">
        <VariantSearch inputRef={searchRef} onPick={pick} onCode={enqueue} />
        {scanSaid.length > 0 && <Alert className="mt-2"><AlertDescription>{scanSaid.map((said, index) => <p key={index}>{said}</p>)}</AlertDescription></Alert>}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {charge.step === "charged" && <Alert><AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>{[t("inStoreSale.done.sale", { number: charge.sale.number }), charge.change && t("inStoreSale.done.change", { amount: money(charge.change.amount) })].filter(Boolean).join(" ")}</span>
          <TextLink href={`${links.orders}/${charge.sale.orderId}`}>{t("inStoreSale.done.view")}</TextLink>
        </AlertDescription></Alert>}
        {notice && rows === null && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
        <SaleLines lines={lines} dispatch={editSale} />
        {lines.length > 0 && <div className="sticky bottom-0 flex flex-col gap-3 border-t bg-background py-3">
          <div className="flex items-baseline justify-between text-xl font-semibold"><span>{t("inStoreSale.lines.total")}</span><span className="tabular-nums">{money(total.amount)}</span></div>
          {pending > 0 && <p role="status" className="text-sm text-muted-foreground">{t("inStoreSale.lines.resolving")}</p>}
          <Button type="button" className="min-h-control" disabled={noMethods || !shiftId || chargeRequested} onClick={openCharge}>
            {t("inStoreSale.lines.charge", { total: money(total.amount) })}</Button>
        </div>}
      </div>
    </div>
  </div>;

  return <PageContainer>
    <PageHeader title={t("inStoreSale.title")} />
    {content}
    {rows !== null && !leaving && <ChargeDialog total={total} rows={rows} onRows={setRows} methods={methods} step={charge.step}
      notice={notice} scanNotice={scanBlockedNotice} onConfirm={() => void confirm()} onCheckAgain={checkAgain} onClose={dismissCharge} />}
    {formOverSale && !leaving && <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("inStoreSale.register.closed")}</DialogTitle></DialogHeader>
        {scanBlockedNotice && <Alert><AlertDescription>{scanBlockedNotice}</AlertDescription></Alert>}
        {openForm}
      </DialogContent>
    </Dialog>}
    {leaving && <Dialog open onOpenChange={(open) => { if (!open) guard.stay(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(guard.mode === "doubt" ? "inStoreSale.leave.doubtTitle" : "inStoreSale.leave.title")}</DialogTitle>
          <DialogDescription>{t(guard.mode === "doubt" ? "inStoreSale.leave.doubtDescription" : "inStoreSale.leave.description")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 sm:flex-row-reverse">
          <Button type="button" variant="destructive" onClick={guard.mode === "doubt" ? guard.leave : discard}>{t(guard.mode === "doubt" ? "inStoreSale.leave.doubtLeave" : "inStoreSale.leave.discard")}</Button>
          <Button type="button" variant="outline" onClick={guard.stay}>{t(guard.mode === "doubt" ? "inStoreSale.leave.doubtStay" : "inStoreSale.leave.stay")}</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </PageContainer>;
}
