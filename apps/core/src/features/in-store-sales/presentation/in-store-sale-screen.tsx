import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { Currency } from "@shared/money";
import type { BuyerIssue } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { VoucherOptions } from "@core/src/features/invoicing/application/voucher-check";
import { issueSaleDocumentMutation, issueSalesNoteMutation } from "@core/src/features/invoicing/client-composition";
import { createCustomerOf, EditCustomerDialog, noCustomer, type CustomerDraft } from "@core/src/features/orders/customer-composition";
import { salesTimeZone } from "@shared/orders-date";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ErrorState } from "@core/app/components/ui/error-state";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { PageContainer } from "@core/app/components/ui/page-container";
import { PageHeader } from "@core/app/components/ui/page-header";
import { TextLink } from "@core/app/components/ui/text-link";
import { formatCurrency } from "@core/app/format-currency";
import { accessRefusalKeys, refusalOf, type AccessRefusal } from "@core/app/lib/access-refusal";
import { RequestError } from "@core/app/lib/request";
import { SaleBranch, type SaleBranchChoice, type SaleBranchOption } from "@core/src/features/branches/client-composition";
import { ChargeDialog, firstRows, isCashRow } from "@core/src/features/in-store-sales/presentation/charge-dialog";
import { chargeReducer, checkRows, initialCharge, newAttempt, typedAmount, type Attempt, type PaymentRow, type SaleMethodsState, type Sent } from "@core/src/features/in-store-sales/presentation/charge-state";
import { chargeFailure, chargeMutation, codeQuery, lineStockQuery, saleVerificationQuery, voucherApi } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { issueVoucher } from "@core/src/features/in-store-sales/presentation/issue-voucher";
import { openTicket, printTicketMutation } from "@core/src/features/in-store-sales/presentation/print-ticket";
import { VoucherFields } from "@core/src/features/in-store-sales/presentation/voucher-fields";
import { prefilled, rememberedVoucherKind, rememberVoucherKind, untouchedVoucher, voucherKindOf, voucherRequestOf } from "@core/src/features/in-store-sales/presentation/voucher-state";
import { SaleLines } from "@core/src/features/in-store-sales/presentation/sale-lines";
import { limitReached, saleReducer, totalOf, type SaleAction, type SaleLine } from "@core/src/features/in-store-sales/presentation/sale-state";
import type { ChargedSaleJson, ChargeErrorJson, ChargeRequest, CodeMatchJson, SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";
import { createScanQueue, useScanner } from "@core/src/features/in-store-sales/presentation/use-scanner";
import { VariantSearch } from "@core/src/features/in-store-sales/presentation/variant-search";
import { canPreviewPdfInline } from "@core/src/shared/presentation/can-preview-pdf-inline";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";

export type RegisterState = Readonly<{ kind: "open"; shiftId: string }> | Readonly<{ kind: "closed" }>
  /** The register of the branch just chosen is being read: nothing is said about it and nothing can be charged yet. */
  | Readonly<{ kind: "loading" }>
  /** `reason` says why when access refused the read; a refused role also loads the page again. */
  | Readonly<{ kind: "unavailable"; reason?: AccessRefusal }>;
export type InStoreSaleScreenProps = Readonly<{
  register: RegisterState;
  /** The person charging, who is the seller unless another is chosen. */
  person: Readonly<{ id: string; name: string }>;
  /** The active people of the team. */
  people: readonly Readonly<{ id: string; name: string }>[];
  /** What the business can issue; `null` while it could not be read. */
  voucherOptions: VoucherOptions | null;
  /** Reads the people and the voucher options again, without ever taking the sale off the screen. */
  reloadOptions: () => void;
  currency: Currency;
  /** Whether the person may configure the payment methods; otherwise the notice says whom to ask. */
  canConfigure: boolean;
  links: Readonly<{ paymentSettings: string; invoicingSettings: string; orders: string }>;
  /** The register's opening form and the company's method list belong to other features: the route connects them. */
  openRegisterForm: (handlers: OpeningHandlers) => ReactNode;
  /** Reads the register again without ever taking the sale off the screen; `true` when it could be read. */
  reloadRegister: () => Promise<boolean>;
  /** Loading and unreadable are states of their own; a list that was read stays through a failed re-read. */
  methods: SaleMethodsState;
  reloadMethods: () => void;
  /** Where the sale is made; absent while the business has no branches. */
  saleBranch?: Readonly<{ choice: SaleBranchChoice; branch: SaleBranchOption | null; choose: (branchId: string) => void }>;
}>;

/** Who opened the register first, when and with how much. */
export type OpenedByOther = Readonly<{ openedByName: string; openedAt: string; openingAmount: Readonly<{ amount: number; currency: string }> }>;
export type OpeningHandlers = Readonly<{ onOpened: () => void; onAlreadyOpen: (details: OpenedByOther) => void;
  /** Reads the register again; `true` says it was read, so a form that is still there opened nothing. */
  onInDoubt: () => Promise<boolean>;
  /** The opening was refused for the branch. */
  onBranchRefused: () => void }>;
const clock = () => Date.now();
const noBranches: NonNullable<InStoreSaleScreenProps["saleBranch"]> = { choice: { kind: "off" }, branch: null, choose: () => {} };

export function InStoreSaleScreen({ register, person, people, voucherOptions, reloadOptions, currency, canConfigure, links, openRegisterForm, reloadRegister, methods, reloadMethods, saleBranch = noBranches }: InStoreSaleScreenProps) {
  const { t, i18n } = useTranslation();
  const [lines, setLines] = useState<readonly SaleLine[]>([]);
  /** The lines as they are now: what a scan resolves against can be older than the last change. */
  const current = useRef(lines);
  const dispatchSale = useCallback((action: SaleAction) => setLines((current.current = saleReducer(current.current, action))), []);
  /** The quantity field focused when a burst began, and what its line had before the burst's keys changed it. */
  const burst = useRef<{ variantId: string; before: number | null } | null>(null);
  const [charge, dispatch] = useReducer(chargeReducer, initialCharge);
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
  const [customer, setCustomer] = useState<CustomerDraft>(noCustomer);
  const [customerOpen, setCustomerOpen] = useState(false);
  /** The chosen seller, with the name they had when chosen; `null` is the person charging. */
  const [chosenSeller, setChosenSeller] = useState<Readonly<{ id: string; name: string }> | null>(null);
  /** The seller a charge refused for not selling in the branch: the field says so until another is chosen. */
  const [refusedSellerId, setRefusedSellerId] = useState<string | null>(null);
  /** The branch a charge refused the person: said until they choose another. */
  const [lostBranch, setLostBranch] = useState<string | null>(null);
  const branchId = saleBranch.branch?.id ?? null;
  /** Without a branch there is nothing to sell from; the lines already typed stay for when there is one. */
  const placed = saleBranch.choice.kind === "off" || branchId !== null;
  const [voucher, setVoucher] = useState(untouchedVoucher);
  const [issues, setIssues] = useState<readonly BuyerIssue[]>([]);
  const charging = useMutation(chargeMutation);
  const ticket = useMutation(printTicketMutation);
  const queryClient = useQueryClient();
  const issueDocument = useMutation(issueSaleDocumentMutation);
  const issueNote = useMutation(issueSalesNoteMutation);
  const searchRef = useRef<HTMLInputElement>(null);

  // The fiscal data is completed and the payment methods are configured in another tab.
  useEffect(() => {
    const reread = () => { reloadOptions(); reloadMethods(); };
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [reloadOptions, reloadMethods]);
  const seller = chosenSeller ?? person;
  const team = people.some((item) => item.id === person.id) ? people : [person, ...people];
  // A later read can lack the chosen one: they stay until the charge refuses them.
  const sellers = team.some((item) => item.id === seller.id) ? team : [...team, seller];
  const voucherKind = voucherOptions === null ? "none" : voucherKindOf(voucher.kind, voucherOptions, rememberedVoucherKind());
  const voucherFields = prefilled(customer);

  const money = (amount: number) => formatCurrency(amount, currency, i18n.language);
  const total = totalOf(lines, currency);
  const shiftId = register.kind === "open" && register.shiftId !== refusedShift ? register.shiftId : null;
  const closed = register.kind === "closed" || (register.kind === "open" && !shiftId);
  const inDoubt = charge.step === "charging" || charge.step === "verifying" || charge.step === "unverified";
  // While the voucher is issued the sale is already recorded: there is nothing to discard.
  const guard = useUnsavedChangesGuard({ dirty: lines.length > 0 && charge.step !== "issuing", inDoubt });
  const settled = charge.step === "charged" || charge.step === "issuing";
  // A branch the person lost takes the form away, so the choice of another one is within reach.
  const formOverSale = closed && lines.length > 0 && !lostBranch;
  const rows = chargeRequested && pending === 0 && lines.length > 0 ? editedRows ?? firstRows(methods, total) : null;
  // A sale recorded while the leave question waited is shown: there is nothing left to discard.
  const leaving = guard.blocked && !settled;
  useEffect(() => { if (guard.blocked && settled) guard.stay(); }, [guard, settled]);
  const dialogOpen = rows !== null || formOverSale || leaving || customerOpen;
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
  /** One code of the queue, which never rejects: a lookup that failed says why. */
  const lookUp = (code: string) => queryClient.fetchQuery(codeQuery(code, branchId)).then(({ match }) => ({ match }), (error: unknown) => ({ reason: refusalOf(error) }));
  const found = (code: string, lookup: Readonly<{ match: CodeMatchJson } | { reason: AccessRefusal | null }>) => {
    if ("reason" in lookup) return addedNothing(lookup.reason ? t(accessRefusalKeys[lookup.reason]) : t("inStoreSale.scan.failed", { code }));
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
  // Another branch has other units: the lines stay and the ones it is short of are marked.
  const readFor = useRef(branchId);
  useEffect(() => {
    if (branchId === null || readFor.current === branchId) return;
    const first = readFor.current === null && current.current.length === 0;
    readFor.current = branchId;
    // The queue of scans looks codes up in the branch it was created for.
    queue.current = null;
    setChosenSeller(null);
    setRefusedSellerId(null);
    setLostBranch(null);
    setNotice(null);
    if (first || current.current.length === 0) return;
    void queryClient.fetchQuery(lineStockQuery(current.current.map((line) => line.variant.variantId), branchId))
      .then(({ lines: stock }) => { if (readFor.current === branchId) dispatchSale({ type: "short", lines: stock }); })
      // The charge reads the stock again, so an unread figure never lets a short sale through.
      .catch(() => {});
  }, [branchId, queryClient, dispatchSale]);
  // Created by the first scan. `found` only reaches setters and refs, so that render's one stays good for the queue's whole life.
  const queue = useRef<((code: string) => void) | null>(null);
  // A new scan or pick clears what was said, unless an earlier one is still being looked up.
  const clearSaid = () => { if (pending === 0) setScanSaid([]); };
  const enqueue = (code: string) => {
    clearSaid();
    (queue.current ??= createScanQueue(lookUp, found, setPending))(code);
  };
  const pick = (variant: SaleVariantJson) => {
    clearSaid();
    add(variant);
  };

  useScanner((code) => {
    // With a window over the sale a scan adds nothing; the screen says which one to close.
    if (dialogOpen || closed) { setBlockedScan(true); return; }
    if (!placed) return;
    if (hasSale) enqueue(code);
  }, () => {
    // A closed select changes by typing, and a quantity field takes the first digits of a numeric code: put both back.
    const before = editedRows;
    const [sellerBefore, voucherBefore, issuesBefore] = [chosenSeller, voucher, issues];
    const focused = document.activeElement;
    const variantId = focused instanceof HTMLInputElement ? focused.closest<HTMLElement>("li[data-variant]")?.dataset.variant : undefined;
    const typed = burst.current = variantId ? { variantId, before: null } : null;
    return () => {
      burst.current = null;
      if (typed && typed.before !== null) dispatchSale({ type: "quantity", variantId: typed.variantId, quantity: typed.before });
      setRows(before);
      setChosenSeller(sellerBefore);
      setVoucher(voucherBefore);
      setIssues(issuesBefore);
    };
  });

  /** A corrected field loses its error; the document number's depends on the document type too, and an incomplete pair on either half. */
  const clearCorrected = (before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>) => setIssues((all) => all.filter((issue) =>
    before[issue.field] === after[issue.field] && !(issue.field === "documentNumber" && before.documentType !== after.documentType)
      && !(issue.rule === "incomplete" && (before.documentNumber !== after.documentNumber || before.name !== after.name))));

  const openCharge = () => {
    setNotice(null);
    setIssues([]);
    ticket.reset();
    setBlockedScan(false);
    dispatch({ type: "open", attempt: newAttempt() });
    setRows(null);
    setChargeRequested(true);
  };
  const closeCharge = () => { setChargeRequested(false); setRows(null); };
  const dismissCharge = () => { closeCharge(); setNotice(null); setBlockedScan(false); setIssues([]); };

  /** The next sale starts empty, for «Público general» and the person charging. */
  const emptySale = () => {
    dispatchSale({ type: "clear" });
    setCustomer(noCustomer);
    setChosenSeller(null);
    setVoucher(untouchedVoucher);
    dismissCharge();
  };

  /** The sale is recorded: its voucher is issued with the id created before charging, and then the ticket prints. */
  const recorded = async (sale: ChargedSaleJson, attempt: Attempt, sent: Sent) => {
    dispatch({ type: "recorded", sale });
    // Where nothing was offered, nobody chose «Sin comprobante».
    if (sent.voucherOffered) rememberVoucherKind(sent.voucher.kind);
    let printable = true;
    if (sent.voucher.kind !== "none") {
      setNotice(null);
      const outcome = await issueVoucher(voucherApi({ queryClient, issueDocument: issueDocument.mutateAsync, issueNote: issueNote.mutateAsync }, sale.orderId, attempt.documentId, sent.voucher, sent.customerName));
      dispatch({ type: "voucher_done", outcome });
      // A voucher that failed or is unknown prints nothing by itself.
      printable = outcome === "issued";
    }
    emptySale();
    // Where a hidden frame cannot print, the ticket opens from the **Imprimir ticket** tap.
    if (printable && canPreviewPdfInline()) ticket.mutate(sale.orderId);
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
      case "BRANCH_NOT_ALLOWED":
        setLostBranch(saleBranch.branch?.name ?? null);
        // The options read again bring the branches the person has now.
        reloadOptions();
        return close(null);
      case "SELLER_NOT_IN_BRANCH":
        setRefusedSellerId(seller.id);
        reloadOptions();
        return close(null);
      case "SELLER_NOT_ACTIVE":
        setChosenSeller(null);
        reloadOptions();
        return close(t("inStoreSale.refused.seller", { name: seller.name }));
      case "INVALID_BUYER": return setIssues(error.issues);
      case "PROFILE_INCOMPLETE": case "TOKEN_REFUSED": case "INVOICING_UNAVAILABLE":
        setNotice(t(error.code === "PROFILE_INCOMPLETE" ? "inStoreSale.voucher.incomplete" : "inStoreSale.voucher.unavailable"));
        return reloadOptions();
      default: return setNotice(t("inStoreSale.refused.invalid"));
    }
  };

  const verify = async (attempt: Attempt, sent: Sent) => {
    let sale: ChargedSaleJson;
    try { ({ sale } = await queryClient.fetchQuery(saleVerificationQuery(attempt.orderId, sent.at))); }
    catch (error) {
      const reason = refusalOf(error);
      // Only a sale still missing when the time ends was not recorded.
      if (reason || !(error instanceof RequestError && error.status === 404)) {
        dispatch({ type: "cannot_verify" });
        setNotice(reason ? t(accessRefusalKeys[reason]) : null);
        return;
      }
      dispatch({ type: "not_recorded" });
      closeCharge();
      setNotice(t("inStoreSale.refused.notRecorded"));
      return;
    }
    await recorded(sale, attempt, sent);
  };

  const confirm = async () => {
    if (charge.step !== "selling" || !charge.attempt || !rows || !shiftId) return;
    const check = checkRows(rows, total, isCashRow(methods));
    if (!check.valid) return;
    const { attempt } = charge;
    const [first, ...rest] = lines;
    if (!first) return;
    const buyer = createCustomerOf(customer);
    const request: ChargeRequest = { orderId: attempt.orderId, shiftId, sellerId: seller.id, expectedTotal: total,
      voucher: voucherRequestOf(voucherKind, voucher, customer), ...(buyer ? { customer: buyer } : {}),
      items: [first, ...rest].map((line) => ({ variantId: line.variant.variantId, quantity: line.quantity })),
      payments: rows.map((row, index) => ({ paymentId: attempt.paymentIds[index]!, paymentMethodId: row.paymentMethodId!,
        amount: { amount: typedAmount(row.amount)!, currency } })) };
    const sentAt = clock();
    setNotice(null);
    setBlockedScan(false);
    setIssues([]);
    const sent: Sent = { total, change: check.change, at: sentAt, voucher: request.voucher, customerName: buyer?.name ?? "",
      voucherOffered: voucherOptions !== "unavailable" };
    dispatch({ type: "confirm", sent });
    let sale: ChargedSaleJson;
    try { ({ sale } = await charging.mutateAsync(request)); }
    catch (error) {
      const failure = chargeFailure(error);
      if (failure.kind === "not_sent") { dispatch({ type: "not_recorded" }); setNotice(t("inStoreSale.charge.notSent")); return; }
      // The sale and the dialog stay: it can be charged once the person is back in.
      if (failure.kind === "refused_access") { dispatch({ type: "not_recorded" }); setNotice(t(accessRefusalKeys[failure.reason])); return; }
      // An order id already used means an earlier attempt was recorded: read it.
      if (failure.kind === "refused" && failure.error.code !== "ORDER_ALREADY_EXISTS") return refused(failure.error);
      dispatch({ type: "lost" });
      return verify(attempt, sent);
    }
    await recorded(sale, attempt, sent);
  };

  const checkAgain = () => {
    if (charge.step !== "unverified") return;
    setNotice(null);
    dispatch({ type: "check_again" });
    void verify(charge.attempt, charge.sent);
  };

  const discard = () => {
    dispatch({ type: "new_sale" });
    emptySale();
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
    onInDoubt: reloadRegister, onBranchRefused: () => {
      setLostBranch(saleBranch.branch?.name ?? null);
      // The options read again bring the branches the person has now.
      reloadOptions();
    } });
  const branchLine = <>
    {lostBranch && <Alert variant="destructive"><AlertDescription>{t("saleBranch.noLonger", { branch: lostBranch })}</AlertDescription></Alert>}
    <SaleBranch choice={saleBranch.choice} branch={saleBranch.branch} onChoose={saleBranch.choose} disabled={inDoubt || charge.step === "issuing"} />
  </>;
  const scanBlockedNotice = blockedScan ? t(rows !== null ? "inStoreSale.scan.closeCharge" : "inStoreSale.scan.closeWindow") : null;

  const noMethods = methods.kind === "ready" && methods.methods.length === 0;
  const noCash = methods.kind === "ready" && !noMethods && !methods.methods.some((method) => method.kind === "cash");
  const methodsNotice = noMethods || noCash ? <Alert><AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
    <span>{t(noMethods ? "inStoreSale.methods.empty" : "inStoreSale.methods.noCash")}</span>
    {canConfigure ? <TextLink href={links.paymentSettings} target="_blank" rel="noopener noreferrer">{t("inStoreSale.methods.configure")}</TextLink>
      : <span>{t("inStoreSale.methods.askAdmin")}</span>}
  </AlertDescription></Alert> : null;

  const registerSaid = t(register.kind === "unavailable" && register.reason ? accessRefusalKeys[register.reason] : "inStoreSale.register.unavailable");
  const retryRegister = <Button type="button" variant="outline" onClick={() => void reloadRegister()}>{t("inStoreSale.register.retry")}</Button>;
  let content;
  if (!placed) content = null;
  else if (!hasSale) content = <ErrorState title={registerSaid} action={retryRegister} />;
  else if (!hasSearch) content = <div className="mx-auto w-full max-w-sm">
    {blockedScan && <Alert className="mb-4"><AlertDescription>{t("inStoreSale.scan.closeWindow")}</AlertDescription></Alert>}
    {!lostBranch && openForm}
  </div>;
  else content = <div className="flex flex-col gap-4">
    {registerUnread && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3"><span>{registerSaid}</span>{retryRegister}</AlertDescription></Alert>}
    {methodsNotice}
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="min-w-0">
        <VariantSearch inputRef={searchRef} onPick={pick} onCode={enqueue} branchId={branchId} />
        {scanSaid.length > 0 && <Alert className="mt-2"><AlertDescription>{scanSaid.map((said, index) => <p key={index}>{said}</p>)}</AlertDescription></Alert>}
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        {charge.step === "charged" && <Alert><AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span>{[t("inStoreSale.done.sale", { number: charge.sale.number }), charge.change && t("inStoreSale.done.change", { amount: money(charge.change.amount) })].filter(Boolean).join(" ")}</span>
          {charge.voucher.kind !== "none" && (charge.voucher.outcome === "failed" || charge.voucher.outcome === "unknown") && <span className="text-destructive">
            {t(`inStoreSale.voucher.${charge.voucher.outcome === "failed" ? "issueFailed" : "issueUnknown"}.${charge.voucher.kind}`)} {t("inStoreSale.voucher.check")}</span>}
          <Button type="button" variant="outline" onClick={() => canPreviewPdfInline() ? ticket.mutate(charge.sale.orderId) : openTicket(charge.sale.orderId)}>{t("inStoreSale.done.print")}</Button>
          <TextLink href={`${links.orders}/${charge.sale.orderId}`}>{t("inStoreSale.done.view")}</TextLink>
        </AlertDescription></Alert>}
        {ticket.isError && <Alert variant="destructive"><AlertDescription>{t("inStoreSale.done.printFailed")}</AlertDescription></Alert>}
        {notice && rows === null && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 break-words"><span className="text-muted-foreground">{t("inStoreSale.customer.label")}: </span>
            {customer.kind === "none" ? t("inStoreSale.customer.general") : customer.name}</p>
          <Button type="button" variant="link" size="inline" onClick={() => { setBlockedScan(false); setCustomerOpen(true); }}>
            {t(customer.kind === "none" ? "inStoreSale.customer.add" : "inStoreSale.customer.change")}</Button>
        </div>
        <Field invalid={refusedSellerId === seller.id}>
          <FieldLabel>{t("inStoreSale.seller.label")}</FieldLabel>
          <Select items={sellers.map((item) => ({ value: item.id, label: item.name }))} value={seller.id} onValueChange={(value) => { setChosenSeller(sellers.find((item) => item.id === value) ?? null); }}>
            <SelectTrigger className="w-full" aria-label={t("inStoreSale.seller.label")}><SelectValue /></SelectTrigger>
            <SelectContent>{sellers.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
          </Select>
          {refusedSellerId === seller.id && <FieldError>{t("saleBranch.sellerRefused", { name: seller.name })}</FieldError>}
        </Field>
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
    {saleBranch.choice.kind !== "off" && <div className="mb-4 flex flex-col gap-3">{branchLine}</div>}
    {content}
    {rows !== null && !leaving && <ChargeDialog branchName={saleBranch.branch?.name ?? null} total={total} rows={rows} onRows={setRows} methods={methods} step={charge.step}
      notice={notice} scanNotice={scanBlockedNotice} blocked={voucherOptions === null}
      voucher={<VoucherFields options={voucherOptions} kind={voucherKind} consumer={voucher.consumer ?? voucherFields.consumer} business={voucher.business ?? voucherFields.business}
        issues={issues} disabled={charge.step !== "selling"} canConfigure={canConfigure} invoicingHref={links.invoicingSettings}
        onKind={(kind) => { setIssues([]); setNotice(null); setVoucher({ ...voucher, kind }); }} onConsumer={(consumer) => { clearCorrected(voucher.consumer ?? voucherFields.consumer, consumer); setVoucher({ ...voucher, consumer }); }}
        onBusiness={(business) => { clearCorrected(voucher.business ?? voucherFields.business, business); setVoucher({ ...voucher, business }); }} onRetry={reloadOptions} />}
      onConfirm={() => void confirm()} onCheckAgain={checkAgain} onClose={dismissCharge} />}
    {customerOpen && <EditCustomerDialog removable={customer.kind !== "none"} markText={null}
      title={customer.kind === "none" ? t("inStoreSale.customer.add") : undefined}
      notice={blockedScan && <Alert><AlertDescription>{t("inStoreSale.scan.closeWindow")}</AlertDescription></Alert>}
      onChange={(next) => { setCustomer(next); setVoucher({ ...voucher, consumer: null, business: null }); }}
      onRemove={() => { setCustomer(noCustomer); setVoucher({ ...voucher, consumer: null, business: null }); }}
      onClose={() => { setCustomerOpen(false); setBlockedScan(false); }} />}
    {formOverSale && placed && !leaving && <Dialog open>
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
