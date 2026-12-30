import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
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
import { Sheet, SheetContent } from "@core/app/components/ui/sheet";
import { TextLink } from "@core/app/components/ui/text-link";
import { formatCurrency } from "@core/app/format-currency";
import { accessRefusalKeys, refusalOf, type AccessRefusal } from "@core/app/lib/access-refusal";
import { RequestError } from "@core/app/lib/request";
import { cn } from "@core/app/lib/utils";
import { SaleBranch, type SaleBranchChoice, type SaleBranchOption } from "@core/src/features/branches/client-composition";
import { ChargeView } from "@core/src/features/in-store-sales/presentation/charge-view";
import { ChargedView } from "@core/src/features/in-store-sales/presentation/charged-view";
import { chargeReducer, initialCharge, newAttempt, type Attempt, type Sent } from "@shared/in-store-charge";
import { checkRows, firstRows, isCashRow, rowsFor, typedAmount, type EditedRows, type PaymentRow, type SaleMethodsState } from "@shared/in-store-payment-rows";
import { chargeFailure, chargeMutation, codeQuery, lineStockQuery, saleVerificationQuery, staleCatalog, voucherApi } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { issueVoucher } from "@core/src/features/in-store-sales/presentation/issue-voucher";
import { openTicket, printTicketMutation } from "@core/src/features/in-store-sales/presentation/print-ticket";
import { VoucherFields } from "@core/src/features/in-store-sales/presentation/voucher-fields";
import { prefilled, untouchedVoucher, voucherKindOf, voucherRequestOf } from "@shared/in-store-voucher";
import { rememberedVoucherKind, rememberVoucherKind } from "@core/src/features/in-store-sales/presentation/voucher-state";
import { ProductOptions, type OpenProduct } from "@core/src/features/in-store-sales/presentation/product-options";
import { SaleCatalog } from "@core/src/features/in-store-sales/presentation/sale-catalog";
import { SalePanel } from "@core/src/features/in-store-sales/presentation/sale-panel";
import { RegisterLink, SaleSearch, SaleTopBar, SellerSelect } from "@core/src/features/in-store-sales/presentation/sale-top-bar";
import { limitReached, saleReducer, totalOf, unitsOf, type SaleAction, type SaleLine } from "@shared/in-store-sale-lines";
import type { ChargeRefusal, ChargedSale, CodeMatch, SaleProduct, SaleVariant } from "@shared/in-store-sale";
import type { ChargeRequest } from "@shared/contracts/in-store-sales";
import { useScanner } from "@core/src/features/in-store-sales/presentation/use-scanner";
import { createScanQueue } from "@shared/scan-queue";
import { usePhone } from "@core/src/features/in-store-sales/presentation/use-phone";
import { canPreviewPdfInline } from "@core/src/shared/presentation/can-preview-pdf-inline";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import { personNameText } from "@core/src/features/users/client-composition";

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
  links: Readonly<{ paymentSettings: string; invoicingSettings: string; orders: string; home: string; cashRegister: string }>;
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
/** How long the last product added stays marked. */
const addedMarkMs = 1500;
/** Enter never confirms a charge: only a tap or a click on **Confirmar cobro** does, so a reader can never charge. */
const holdEnter = (event: KeyboardEvent) => { if (event.key === "Enter" && (event.target instanceof HTMLInputElement || (event.target as HTMLElement).dataset.confirm)) event.preventDefault(); };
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
  /** **Cobrar** was tapped: the charge opens once no scan is left to resolve. */
  const [chargeRequested, setChargeRequested] = useState(false);
  /** The payment rows once touched, kept until the sale ends or is emptied; before that, one row for the current total. */
  const [editedRows, setEditedRows] = useState<EditedRows | null>(null);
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
  const [text, setText] = useState("");
  const [product, setProduct] = useState<OpenProduct | null>(null);
  const [added, setAdded] = useState<Readonly<{ variantId: string }> | null>(null);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(null), addedMarkMs);
    return () => clearTimeout(timer);
  }, [added]);
  const phone = usePhone();
  /** On a phone the sale opens over the catalog with **Ver venta**. */
  const [saleOpen, setSaleOpen] = useState(false);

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
  const rows = chargeRequested && pending === 0 && lines.length > 0 ? editedRows ? rowsFor(editedRows, total) : firstRows(methods, total) : null;
  const setRows = (next: readonly PaymentRow[]) => setEditedRows({ rows: next, total });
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
    // With no products left there is nothing to charge: a **Cobrar** still waiting for a scan is forgotten, and so are the payments.
    if (current.current.length === 0) { setChargeRequested(false); setEditedRows(null); }
  };
  const addVariant = (variant: SaleVariant) => {
    setProduct(null);
    setAdded({ variantId: variant.variantId });
    // The first product of the next sale takes the last one's number and change away.
    dispatch({ type: "new_sale_started" });
    editSale({ type: "add", variant });
    focusSearch();
  };

  /** A product that did not get in: a **Cobrar** that was waiting for it does not open, so it cannot leave uncharged unseen. */
  const addedNothing = (said: string) => {
    setProduct(null);
    setSaleOpen(false);
    setScanSaid((all) => [...all, said]);
    setChargeRequested(false);
    focusSearch();
  };
  /** One code of the queue, which never rejects: a lookup that failed says why. */
  const lookUp = (code: string) => queryClient.fetchQuery(codeQuery(code, branchId)).then(({ match }) => ({ match }), (error: unknown) => ({ reason: refusalOf(error) }));
  const found = (code: string, lookup: Readonly<{ match: CodeMatch } | { reason: AccessRefusal | null }>) => {
    if ("reason" in lookup) return addedNothing(lookup.reason ? t(accessRefusalKeys[lookup.reason]) : t("inStoreSale.scan.failed", { code }));
    if (!lookup.match) return addedNothing(t("inStoreSale.scan.unknownCode", { code }));
    if (lookup.match.status === "deactivated") return addedNothing(t("inStoreSale.scan.deactivated", { name: lookup.match.name }));
    add(lookup.match.variant);
  };
  const add = (variant: SaleVariant) => {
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
    setProduct(null);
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
  const pick = (variant: SaleVariant) => {
    clearSaid();
    add(variant);
  };

  useScanner((code) => {
    // While charging, or with a window over the sale, a scan adds nothing; the screen says what to do first.
    if (dialogOpen || closed) { setBlockedScan(true); setSaleOpen(false); return; }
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
      setEditedRows(before);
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
    dispatch({ type: "open", attempt: newAttempt(() => crypto.randomUUID()) });
    setProduct(null);
    setSaleOpen(false);
    setChargeRequested(true);
  };
  const closeCharge = () => setChargeRequested(false);
  const dismissCharge = () => { closeCharge(); setNotice(null); setBlockedScan(false); setIssues([]); };

  /** The next sale starts empty, for «Público general» and the person charging. */
  const emptySale = () => {
    dispatchSale({ type: "clear" });
    setCustomer(noCustomer);
    setChosenSeller(null);
    setVoucher(untouchedVoucher);
    setEditedRows(null);
    dismissCharge();
  };

  /** The sale is recorded: its voucher is issued with the id created before charging, and then the ticket prints. */
  const recorded = async (sale: ChargedSale, attempt: Attempt, sent: Sent) => {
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
    setText("");
    void queryClient.invalidateQueries(staleCatalog);
    // Where a hidden frame cannot print, the ticket opens from the **Imprimir ticket** tap.
    if (printable && canPreviewPdfInline()) ticket.mutate(sale.orderId);
  };

  /** Nothing was recorded: what each refusal does to the sale and to the charge. */
  const refused = (error: ChargeRefusal) => {
    dispatch({ type: "not_recorded" });
    const close = (said: string | null) => { closeCharge(); setNotice(said); };
    // The catalog showed older units or prices than the ones that refused the charge.
    if (error.code === "TOTAL_CHANGED" || error.code === "INSUFFICIENT_STOCK" || error.code === "VARIANT_NOT_FOUND") void queryClient.invalidateQueries(staleCatalog);
    switch (error.code) {
      case "TOTAL_CHANGED":
        dispatchSale({ type: "repriced", lines: error.lines });
        return close(t("inStoreSale.refused.totalChanged", { total: money(error.total.amount) }));
      case "INSUFFICIENT_STOCK":
        dispatchSale({ type: "short", lines: error.lines });
        // On a phone the lines that say so are in the sale.
        setSaleOpen(true);
        return close(error.lines.length > 0 ? null : t("inStoreSale.refused.stock"));
      case "VARIANT_NOT_FOUND":
        dispatchSale({ type: "unavailable", variantId: error.variantId });
        setSaleOpen(true);
        return close(t("inStoreSale.refused.variant"));
      case "REGISTER_CLOSED":
        setRefusedShift(shiftId);
        void reloadRegister();
        return close(null);
      case "PAYMENT_METHOD_NOT_FOUND":
        reloadMethods();
        if (rows) setRows(rows.map((row) => row.paymentMethodId === error.paymentMethodId ? { ...row, paymentMethodId: null } : row));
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
    let sale: ChargedSale;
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
    setSaleOpen(false);
    setIssues([]);
    const sent: Sent = { total, change: check.change, at: sentAt, voucher: request.voucher, customerName: buyer?.name ?? "",
      voucherOffered: voucherOptions !== "unavailable" };
    dispatch({ type: "confirm", sent });
    let sale: ChargedSale;
    try { ({ sale } = await charging.mutateAsync(request)); }
    catch (error) {
      const failure = chargeFailure(error);
      if (failure.kind === "not_sent") { dispatch({ type: "not_recorded" }); setNotice(t("inStoreSale.charge.notSent")); return; }
      // The sale and the charge stay: it can be charged once the person is back in.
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
    setSaleOpen(false);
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
    if (details) setNotice(t("cashRegister.open.alreadyOpen", { name: personNameText(t, details.openedByName),
      time: new Date(details.openedAt).toLocaleTimeString(i18n.language === "pt" ? "pt-BR" : "es-PE", { hour: "numeric", minute: "2-digit", timeZone: salesTimeZone }),
      amount: formatCurrency(details.openingAmount.amount, details.openingAmount.currency, i18n.language) }));
    void reloadRegister();
  };
  // The form is the one of «Caja»; only here its controls measure 44 px at every width.
  const openForm = <div className="[&_[data-slot=button]]:min-h-touch [&_[data-slot=input]]:min-h-touch">{openRegisterForm({ onOpened: () => opened(null), onAlreadyOpen: opened, 
    onInDoubt: reloadRegister, onBranchRefused: () => {
      setLostBranch(saleBranch.branch?.name ?? null);
      // The options read again bring the branches the person has now.
      reloadOptions();
    } })}</div>;

  /** A product with one variant goes in with the tap; the others open their combinations, or close them with a second tap. */
  const tapProduct = (tapped: SaleProduct, card: HTMLElement) => {
    const [only, ...others] = tapped.variants;
    if (only && others.length === 0) return pick(only);
    setProduct((open) => open?.product.productId === tapped.productId ? null : { product: tapped, card });
  };
  const newSale = () => {
    dispatch({ type: "new_sale_started" });
    setText("");
    ticket.reset();
    focusSearch();
  };
  const units = useMemo(() => {
    const count = new Map<string, number>();
    for (const { variant, quantity } of lines) count.set(variant.productId, (count.get(variant.productId) ?? 0) + quantity);
    return count;
  }, [lines]);

  const noMethods = methods.kind === "ready" && methods.methods.length === 0;
  const noCash = methods.kind === "ready" && !noMethods && !methods.methods.some((method) => method.kind === "cash");
  const methodsNotice = noMethods || noCash ? <Alert><AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
    <span>{t(noMethods ? "inStoreSale.methods.empty" : "inStoreSale.methods.noCash")}</span>
    {canConfigure ? <TextLink className="inline-flex min-h-touch items-center" href={links.paymentSettings} target="_blank" rel="noopener noreferrer">{t("inStoreSale.methods.configure")}</TextLink>
      : <span>{t("inStoreSale.methods.askAdmin")}</span>}
  </AlertDescription></Alert> : null;

  const registerSaid = t(register.kind === "unavailable" && register.reason ? accessRefusalKeys[register.reason] : "inStoreSale.register.unavailable");
  const retryRegister = <Button type="button" variant="outline" className="min-h-touch" onClick={() => void reloadRegister()}>{t("inStoreSale.register.retry")}</Button>;
  const selling = placed && hasSale && hasSearch;
  const busy = inDoubt || charge.step === "issuing";
  /** Typing after a sale looks for the next one's first product. */
  const charged = charge.step === "charged" && !text.trim() ? charge : null;
  const check = rows && checkRows(rows, total, isCashRow(methods));

  const action = charge.step === "unverified"
    ? <Button type="button" className="h-16 w-full text-lg font-semibold" onClick={checkAgain}>{t("inStoreSale.charge.checkAgain")}</Button>
    : rows !== null
      ? <Button type="button" data-confirm="true" className="h-16 w-full text-lg font-semibold" disabled={busy || voucherOptions === null || methods.kind !== "ready" || !check?.valid} onClick={() => void confirm()}>
        {t(charge.step === "charging" ? "inStoreSale.charge.charging" : charge.step === "issuing" ? "inStoreSale.charge.issuing" : "inStoreSale.charge.confirm")}</Button>
      : <Button type="button" className="h-16 w-full text-lg font-semibold" disabled={lines.length === 0 || noMethods || !shiftId || chargeRequested} onClick={openCharge}>
        {phone && !saleOpen ? t("inStoreSale.lines.charge", { total: money(total.amount) }) : t("inStoreSale.lines.chargeSale")}</Button>;
  const panel = <SalePanel customerName={customer.kind === "none" ? null : customer.name} customerDisabled={busy} onCustomer={() => { setBlockedScan(false); setCustomerOpen(true); }}
    lines={lines} added={added} dispatch={rows === null ? editSale : null} total={total} resolving={pending > 0} action={action} />;
  const registerAndSeller = <>
    <RegisterLink state={shiftId ? "open" : closed ? "closed" : "unknown"} href={links.cashRegister} />
    <SellerSelect seller={seller} sellers={sellers} invalid={refusedSellerId === seller.id} disabled={busy} onSeller={(id) => setChosenSeller(sellers.find((item) => item.id === id) ?? null)} />
  </>;

  return <>
    <div className="flex h-dvh flex-col bg-background" onKeyDown={rows !== null ? holdEnter : undefined}>
      <h1 className="sr-only">{t("inStoreSale.title")}</h1>
      <SaleTopBar home={links.home} back={rows !== null ? { onBack: dismissCharge, disabled: busy } : null}
        search={selling && rows === null && <SaleSearch phone={phone} inputRef={searchRef} text={text} onText={setText} onCode={enqueue}
          onDown={() => document.querySelector<HTMLElement>("[data-product]:not(:disabled)")?.focus()} />}
        branch={placed && saleBranch.choice.kind !== "off" && <SaleBranch touch choice={saleBranch.choice} branch={saleBranch.branch} onChoose={saleBranch.choose} disabled={busy || rows !== null} />}>
        {!phone && <div className="flex min-w-0 items-center gap-1 max-md:hidden">{registerAndSeller}</div>}
      </SaleTopBar>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex max-h-1/2 shrink-0 flex-col gap-2 overflow-y-auto px-3 pt-3 empty:hidden md:px-4 md:pt-4">
            {lostBranch && <Alert variant="destructive"><AlertDescription>{t("saleBranch.noLonger", { branch: lostBranch })}</AlertDescription></Alert>}
            {selling && registerUnread && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3"><span>{registerSaid}</span>{retryRegister}</AlertDescription></Alert>}
            {selling && noMethods && methodsNotice}
            {ticket.isError && !charged && <Alert variant="destructive"><AlertDescription>{t("inStoreSale.done.printFailed")}</AlertDescription></Alert>}
            {refusedSellerId === seller.id && <Alert variant="destructive"><AlertDescription>{t("saleBranch.sellerRefused", { name: seller.name })}</AlertDescription></Alert>}
            {notice && <Alert variant={rows !== null ? "destructive" : "default"}><AlertDescription>{notice}</AlertDescription></Alert>}
            {scanSaid.length > 0 && <Alert><AlertDescription>{scanSaid.map((said, index) => <p key={index}>{said}</p>)}</AlertDescription></Alert>}
            {blockedScan && !customerOpen && !formOverSale && <Alert><AlertDescription>{t(rows !== null ? "inStoreSale.scan.closeCharge" : "inStoreSale.scan.closeWindow")}</AlertDescription></Alert>}
          </div>
          {!placed && <div className="p-4"><SaleBranch touch choice={saleBranch.choice} branch={null} onChoose={saleBranch.choose} /></div>}
          {placed && !hasSale && <div className="p-4"><ErrorState title={registerSaid} action={retryRegister} /></div>}
          {placed && hasSale && !hasSearch && !lostBranch && <div className="mx-auto w-full max-w-sm overflow-y-auto p-4 md:py-10">{openForm}</div>}
          {/* It stays under the charge, so coming back finds the same products in the same place. */}
          {selling && <div className={cn("flex min-h-0 flex-1 flex-col", (rows !== null || charged) && "hidden")}>
            <SaleCatalog key={branchId ?? ""} text={text} branchId={branchId} units={units} openProductId={product?.product.productId ?? null} onProduct={tapProduct} />
          </div>}
          {rows !== null && check && <ChargeView branchName={saleBranch.branch?.name ?? null} total={total} rows={rows} check={check} onRows={setRows} methods={methods} methodsNotice={noCash && methodsNotice} step={charge.step}
            voucher={<VoucherFields options={voucherOptions} kind={voucherKind} consumer={voucher.consumer ?? voucherFields.consumer} business={voucher.business ?? voucherFields.business}
              issues={issues} disabled={charge.step !== "selling"} canConfigure={canConfigure} invoicingHref={links.invoicingSettings}
              onKind={(kind) => { setIssues([]); setNotice(null); setVoucher({ ...voucher, kind }); }} onConsumer={(consumer) => { clearCorrected(voucher.consumer ?? voucherFields.consumer, consumer); setVoucher({ ...voucher, consumer }); }}
              onBusiness={(business) => { clearCorrected(voucher.business ?? voucherFields.business, business); setVoucher({ ...voucher, business }); }} onRetry={reloadOptions} />} />}
          {selling && charged && <ChargedView charge={charged} orderHref={`${links.orders}/${charged.sale.orderId}`} printFailed={ticket.isError} onNewSale={newSale}
            onPrint={() => canPreviewPdfInline() ? ticket.mutate(charged.sale.orderId) : openTicket(charged.sale.orderId)} />}
        </div>
        {selling && !charged && !phone && <aside aria-label={t("inStoreSale.lines.sale")} className="flex w-88 shrink-0 flex-col border-l max-md:hidden xl:w-104">{panel}</aside>}
      </div>
      {selling && !charged && phone && <div className="flex shrink-0 items-center gap-3 border-t bg-card px-4 py-3">
        <Button type="button" variant="ghost" className="-ml-2 h-auto min-h-touch min-w-0 flex-col items-start gap-0 px-2 text-base" onClick={() => setSaleOpen(true)}>
          <span className="font-semibold">{t("inStoreSale.lines.products", { count: unitsOf(lines) })}</span>
          <span className="text-sm text-primary">{t("inStoreSale.lines.view")}</span></Button>
        <div className="ml-auto w-3/5">{!saleOpen && action}</div>
      </div>}
      {phone && selling && !charged && <Sheet open={saleOpen} onOpenChange={setSaleOpen}>
        <SheetContent side="bottom" title={t("inStoreSale.lines.sale")} description="">
          <div className="flex shrink-0 flex-wrap items-center border-b bg-card px-2">{registerAndSeller}</div>
          {panel}
        </SheetContent>
      </Sheet>}
      {product && selling && rows === null && <ProductOptions key={product.product.productId} open={product} phone={phone} onAdd={pick} onClose={() => setProduct(null)} />}
    </div>
    {customerOpen && <EditCustomerDialog removable={customer.kind !== "none"} markText={null}
      title={customer.kind === "none" ? t("inStoreSale.customer.add") : undefined}
      notice={blockedScan && <Alert><AlertDescription>{t("inStoreSale.scan.closeWindow")}</AlertDescription></Alert>}
      onChange={(next) => { setCustomer(next); setVoucher({ ...voucher, consumer: null, business: null }); }}
      onRemove={() => { setCustomer(noCustomer); setVoucher({ ...voucher, consumer: null, business: null }); }}
      onClose={() => { setCustomerOpen(false); setBlockedScan(false); }} />}
    {formOverSale && placed && !leaving && <Dialog open>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("inStoreSale.register.closed")}</DialogTitle></DialogHeader>
        {blockedScan && <Alert><AlertDescription>{t("inStoreSale.scan.closeWindow")}</AlertDescription></Alert>}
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
          <Button type="button" variant="destructive" className="min-h-touch" onClick={guard.mode === "doubt" ? guard.leave : discard}>{t(guard.mode === "doubt" ? "inStoreSale.leave.doubtLeave" : "inStoreSale.leave.discard")}</Button>
          <Button type="button" variant="outline" className="min-h-touch" onClick={guard.stay}>{t(guard.mode === "doubt" ? "inStoreSale.leave.doubtStay" : "inStoreSale.leave.stay")}</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </>;
}
