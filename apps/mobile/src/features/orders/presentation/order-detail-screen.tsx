/** @jsxImportSource react */
// THESIS: understand the sale, then act on delivery beside its data; approved order-detail A.
// OWN-WORLD: Caramelo sobrio, Inter, flat token surfaces, discreet borders and native symbols.
// STORY: inspect products and payments, consult and fulfill delivery, disclose technical details.
// FIRST VIEWPORT: compact header, buyer, receipt notice, products then payment; actions stay contextual.
// FORM: user-approved round2-a-resumen-conectado.png; grouped summary and compact contextual rows.
// FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import type { PaymentSelection } from "@mobile/features/orders/domain/order-draft";
import type { PaymentNames } from "@mobile/features/orders/application/load-order-detail";
import { paymentChoiceReady } from "@mobile/features/orders/domain/payment-method-choice";
import { presetSelection, selectionInList } from "@mobile/features/orders/domain/payment-selection";
import type { WalletProvider } from "@shared/wallet-providers";
import { usePaymentMethods, type PaymentMethodChoices } from "@mobile/features/orders/presentation/use-payment-methods";
import type { CancellationRequestError, CancellationRecoveryError } from "@mobile/features/orders/application/cancel-order";
import { orderFulfillmentBlock } from "@shared/orders-fulfillment";
import { mentionedPriceNote } from "@shared/mentioned-price";
import { PaymentFields, type PaymentFieldsValue } from "@mobile/features/orders/presentation/payment-fields";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import * as Crypto from "expo-crypto";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import { subtract, type Money } from "@shared/money";
import { sameMoney, type VariantPricingById } from "@mobile/features/orders/domain/order-estimates";
import { ok } from "@shared/functional";
import { offersPartialStockDeduction, paymentProgress } from "@shared/orders-payment";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { ConfirmOrderReviewResponse, OrderReviewResponse } from "@shared/contracts/order-review";
import { orders } from "@mobile/features/orders/composition";
import { confirmPaymentFailure } from "@mobile/features/orders/application/order-operations";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useNotices } from "@mobile/features/notifications/composition";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useOrderResult } from "@mobile/features/orders/presentation/order-result";
import { documentTypeLabel, orderLanguage, orderStatusLabel } from "@mobile/features/orders/presentation/order-labels";
import { PaymentBadge, PaymentRegisterSheet, PaymentRow, PaymentSummary, paymentAmountMessage, paymentAmountProblem, paymentMethodLabel } from "@mobile/features/orders/presentation/order-payment-parts";
import { DeliveryBadge, DeliveryRow, deliveryRowSymbols, useShippingSummary } from "@mobile/features/orders/presentation/order-delivery-parts";
import { WalletCandidates, type WalletCandidatesState } from "@mobile/features/orders/presentation/wallet-candidates";
import { walletPaymentTime } from "@mobile/features/orders/presentation/wallet-labels";
import { AmountMismatchNotice, type AmountMismatchView } from "@mobile/features/orders/presentation/amount-mismatch-notice";
import { approvalPrefill } from "@mobile/features/orders/presentation/approval-prefill";
import { useDispatchPrint } from "@mobile/features/orders/presentation/dispatch-print-review";
import { OrderDayField } from "@mobile/features/orders/presentation/order-day-field";
import { useCopyLink } from "@mobile/features/catalog/presentation/use-copy-link";
import { OrderBuyerName } from "@mobile/features/orders/presentation/order-buyer";
import { CurrentCustomerLine } from "@mobile/features/orders/presentation/current-customer-line";
import { OrderItemsEditor, estimatedDraftTotal, draftLines, isDraftDirty, reconcileLostSave, startItemsDraft, type ItemsDraft, type ItemsLine } from "@mobile/features/orders/presentation/order-items-editor";
import { isWaitingDue, joinLabels, shortStockLines } from "@mobile/features/orders/presentation/order-stock";
import { DoubtBadge } from "@mobile/features/orders/presentation/doubt-badge";
import { MessageChangesBlock } from "@mobile/features/orders/presentation/message-changes-block";
import { OrderReviewModal } from "@mobile/features/orders/presentation/order-review-modal";
import { loadVariantPricing, recordLinkAction, undoMessage, type LinkActionKind, type UndoOutcome } from "@mobile/features/orders/presentation/order-review-actions";
import { countsText, doubtsByItem, lowerFirst, meanwhileText, reasonText, undoConfirmationLines, undoRefusalText } from "@mobile/features/orders/presentation/order-review-model";
import { ReviewPoints } from "@mobile/features/orders/presentation/review-points";
import { useTheme } from "@mobile/hooks/use-theme";
import translations from "@mobile/i18n";
import { normalizeDecimalInput } from "@mobile/shared/decimal-input";

const money = (amount: number, currency: string, locale: string) => new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
const date = (value: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: "America/Lima" }).format(new Date(value));

/** Notices that arrive in a burst refresh the open order once, this long after the first. */
const noticeReloadWindowMs = 2000;

export type CancellationUiState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" | "verifying"; orderId: string }>
  | Readonly<{ kind: "failed"; error: CancellationRequestError }>
  | Readonly<{ kind: "uncertain"; orderId: string; cause: CancellationRecoveryError }>;

type CheckoutLinkState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; url: string; sendUrl: string | null }>
  | Readonly<{ kind: "subdomain_required" }>
  | Readonly<{ kind: "error" }>;

/** Both need one confirmed payment and both deduct stock, but the reason names the operation. */
const fulfillmentKey = (operation: "ship" | "deliver" | null, code: string) => operation === "ship" && code === "PAYMENT_REQUIRED" ? "SHIP_PAYMENT_REQUIRED"
  : operation === "deliver" && code === "INSUFFICIENT_STOCK" ? "DELIVER_INSUFFICIENT_STOCK" : code;

/** What the item edit tells the seller: the bar shows the failures while editing, the products card shows how an edit ended. */
type ItemsNotice = "saved" | "savedWaiting" | "savedTotal" | "savedWaitingTotal" | "saveShipped" | "saveDelivered" | "saveCancelled" | "conflict" | "offline" | "notFound" | "failed" | "doubt" | "checkFailed" | "deactivated";
/** Answers that may have been lost after the request left: the order is read to know whether the edit went through. */
const lostAnswerCodes = new Set<string>(["NETWORK_ERROR", "SERVER_ERROR", "INTERNAL_ERROR", "INVALID_RESPONSE"]);

export default function OrderDetailScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  const shippingSummary = useShippingSummary();
  const locale = i18n.language === 'pt-BR' ? 'pt-BR' : 'es-PE';
  const { id, noticeAt } = useLocalSearchParams<{ id: string; noticeAt?: string }>();
  const { state } = useAccess();
  const { notice, clear } = useOrderResult();
  const [order, setOrderState] = useState<OrderAggregateResponse | null>(null);
  /** A write answer carries no store link: the order keeps the last one a load carried. */
  const setOrder = useCallback((next: React.SetStateAction<OrderAggregateResponse | null>) => setOrderState(previous => {
    const value = typeof next === "function" ? next(previous) : next;
    return value && !value.checkoutLink && previous?.id === value.id && previous.checkoutLink ? { ...value, checkoutLink: previous.checkoutLink } : value;
  }), []);
  /** What method each payment was recorded with, from the order's payment-methods read; null until a read succeeds. */
  const [names, setNames] = useState<PaymentNames | null>(null);
  const [orderReview, setOrderReview] = useState<OrderReviewResponse | null>(null);
  // The review modal, with the link action that opened it (null from the detail).
  const [reviewFlow, setReviewFlow] = useState<Readonly<{ origin: "link" | "detail"; action: LinkActionKind | null }> | null>(null);
  // «Mientras revisabas…» stays in the link card until the seller leaves the screen.
  const [meanwhile, setMeanwhile] = useState<string | null>(null);
  const [undoNotice, setUndoNotice] = useState<Readonly<{ text: string; tone: "alert" | "polite" }> | null>(null);
  const [undoing, setUndoing] = useState(false);
  const [loadingRows, setLoadingRows] = useState(false);
  const allRows = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [linkResult, setLinkResult] = useState<Readonly<{ orderId: string; link: Exclude<CheckoutLinkState, { kind: "loading" }> }> | null>(null);
  const [linkRefresh, setLinkRefresh] = useState(0);
  const linkRequest = useRef(0);
  const checkoutGeneration = useRef(0);
  const [paymentError, setPaymentError] = useState("");
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);
  // What the last recorded payment left behind; it stays until the seller starts another payment, delivery or fulfillment action.
  const [paymentLine, setPaymentLine] = useState<"recorded" | "waiting" | "walletConfirmed" | null>(null);
  const [candidates, setCandidates] = useState<WalletCandidatesState | null>(null);
  /** The report whose «Es este pago» got no answer: its actions stay disabled until the order is read again. */
  const [doubtPaymentId, setDoubtPaymentId] = useState<string | null>(null);
  const doubtRef = useRef<string | null>(null);
  const candidateLoad = useRef(0);
  const [savingPayment, setSavingPayment] = useState<string | null>(null);
  const [fulfilling, setFulfilling] = useState<"ship" | "deliver" | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [fulfillmentMessage, setFulfillmentMessage] = useState("");
  const [fulfillmentError, setFulfillmentError] = useState("");
  const manualPaymentId = useRef<string | null>(null);
  const loaded = useRef(false);
  const scroll = useRef<ScrollView>(null);
  const paymentPosition = useRef(0);
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [internalOpen, setInternalOpen] = useState(false);
  const [editor, setEditor] = useState<"manual" | { paymentId: string; receiptImageId: string; notice: AmountMismatchView | null } | null>(null);
  const [rejection, setRejection] = useState<{ reason: string } | null>(null);
  const companyId = state.status === "ready" ? state.company.id : "";
  const choices = usePaymentMethods(companyId);
  const [cancellation, setCancellation] = useState<CancellationUiState>({ kind: "idle" });
  const [detailRefreshFailed, setDetailRefreshFailed] = useState(false);
  const cancellationLock = useRef(false);
  const [itemsDraft, setItemsDraft] = useState<ItemsDraft | null>(null);
  const [itemsNotice, setItemsNotice] = useState<ItemsNotice | null>(null);
  const [savingItems, setSavingItems] = useState(false);
  /** What the variants cost now, read when editing starts; null while loading or when the read failed (stored prices stay). */
  const [variantPricing, setVariantPricing] = useState<VariantPricingById | null>(null);
  /** The stored total the last saved edit names when it differs from the estimate shown. */
  const [savedTotal, setSavedTotal] = useState<string>("");
  const sentLines = useRef<ItemsLine[]>([]);
  const itemsDirty = itemsDraft !== null && isDraftDirty(itemsDraft);
  const scope = `${state.status === "ready" ? state.user.id : ""}:${companyId}:${id}`;
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  const cancellationBusy = cancellation.kind === "submitting" || cancellation.kind === "verifying";
  const cancellationBlocked = cancellationBusy || cancellation.kind === "uncertain" || detailRefreshFailed;
  // A result belongs to the order it was read for, so another order never shows this one's link while its own loads.
  const carried = order?.checkoutLink ?? null;
  const checkoutLink: CheckoutLinkState = carried ?? (linkResult && linkResult.orderId === order?.id ? linkResult.link : { kind: "loading" });
  const [sendFailed, setSendFailed] = useState(false);
  const { copied, copy: copyLink, open: openLink } = useCopyLink(checkoutLink.kind === "ready" ? checkoutLink.url : null);
  const writeBusy = cancellationBlocked || !!savingPayment || doubtPaymentId !== null || !!fulfilling || rescheduling || savingItems;
  /** The order and the names of its payments in one parallel read; a names failure keeps the names on screen and never fails the read. */
  const readOrder = useCallback(async (orderId: string) => {
    const detail = await orders.loadOrderDetail(orderId);
    if (!detail.success) return detail;
    if (detail.data.names) setNames(detail.data.names);
    return ok(detail.data.order);
  }, []);
  /** The order and its review are one read: either failing fails it. */
  const loadBoth = useCallback(async (orderId: string) => {
    const [aggregate, review] = await Promise.all([readOrder(orderId), orders.loadOrderReview(orderId, allRows.current ? { allRows: true } : undefined)]);
    if (!aggregate.success) return aggregate;
    return review.success ? ok({ order: aggregate.data, review: review.data }) : review;
  }, [readOrder]);
  const loadCandidates = useCallback(async (paymentId: string) => {
    const token = ++candidateLoad.current;
    setCandidates({ kind: "loading" });
    const result = await orders.listWalletCandidates(id, paymentId);
    if (token === candidateLoad.current) setCandidates(result.success ? { kind: "ready", candidates: result.data } : { kind: "error" });
  }, [id]);
  /** The order was read again after an unknown answer: whatever it says now is the result. */
  const settleDoubt = useCallback((fresh: OrderAggregateResponse) => {
    const paymentId = doubtRef.current;
    doubtRef.current = null; setDoubtPaymentId(null); setPaymentError("");
    const payment = fresh.payments.find(row => row.id === paymentId);
    if (!paymentId) return;
    if (payment?.status === "reported") { void loadCandidates(paymentId); return; }
    setEditor(null); setRejection(null);
    if (payment?.status === "confirmed") setPaymentLine(isWaitingDue(fresh.stockDue) ? "waiting" : payment.data.walletPayment ? "walletConfirmed" : "recorded");
  }, [loadCandidates]);
  const reload = useCallback(async (silent = false) => {
    const generation = checkoutGeneration.current;
    const requestScope = scope;
    if (!silent) setLoading(true);
    const fresh = await loadBoth(id);
    if (generation !== checkoutGeneration.current || requestScope !== currentScope.current) return;
    // A refresh the seller did not ask for keeps what is on screen when it fails.
    if (fresh.success) { setOrder(fresh.data.order); setOrderReview(fresh.data.review); setError(""); loaded.current = true; if (doubtRef.current) settleDoubt(fresh.data.order); }
    else if (!silent) setError(fresh.error.code === "ORDER_NOT_FOUND" ? translations.t('orderNotFound') : translations.t('loadOrderError'));
    setLoading(false);
  }, [id, scope, loadBoth, setOrder, settleDoubt]);
  const confirmDiscardItems = (onConfirm: () => void) => showConfirmation({ title: t("itemsEdit.discardTitle"), confirmLabel: t("itemsEdit.discard"), cancelLabel: t("itemsEdit.keepEditing"), destructive: true, onConfirm });
  const leaveAllowed = useRef(false);
  // Swipe-back, the header button and the hardware back all ask before dropping unsaved product edits.
  usePreventRemove(itemsDirty, ({ data }) => {
    if (leaveAllowed.current) { navigation.dispatch(data.action); return; }
    confirmDiscardItems(() => { leaveAllowed.current = true; navigation.dispatch(data.action); });
  });
  // The status line belongs to the screen: it clears when the seller really leaves it, not when the order reloads.
  useFocusEffect(useCallback(() => () => { setPaymentLine(null); setMeanwhile(null); }, []));
  // A notice tapped while this very order is open navigates to the same route; its `noticeAt` is the only change.
  const handledNoticeAt = useRef(noticeAt);
  useFocusEffect(useCallback(() => {
    if (noticeAt === handledNoticeAt.current) return;
    handledNoticeAt.current = noticeAt;
    if (companyId) void reload(true);
  }, [noticeAt, companyId, reload]));
  const noticeWatch = useNotices()?.watchArrivals;
  const writing = useRef(false);
  useLayoutEffect(() => { writing.current = writeBusy; });
  // Any notice that arrives while the order is open may have changed it: refresh it, coalescing a burst.
  useFocusEffect(useCallback(() => {
    if (!noticeWatch || !companyId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = () => {
      // A write in flight owns the screen; look again after it settles.
      if (writing.current || cancellationLock.current) { timer = setTimeout(refresh, noticeReloadWindowMs); return; }
      timer = null;
      void reload(true);
    };
    const stop = noticeWatch(() => { if (timer === null) timer = setTimeout(refresh, noticeReloadWindowMs); });
    return () => { stop(); if (timer !== null) clearTimeout(timer); };
  }, [noticeWatch, companyId, reload]));
  async function confirmPayment(paymentId: string, source: "manual" | "buyer_report", amountText: string,
    method: PaymentSelection, deductStockIfPartial: boolean) {
    if (!order || cancellationLock.current || writeBusy || order.cancelled) return;
    const amount = Number(normalizeDecimalInput(amountText));
    if (!Number.isFinite(amount) || amount <= 0 || !/^\d+(?:[.,]\d{1,2})?$/.test(amountText.trim())) {
      setPaymentError(t("invalidPaymentAmount")); return;
    }
    setSavingPayment(paymentId); setPaymentError(""); setPaymentLine(null);
    const money = { amount, currency: order.total.currency };
    const result = await orders.registerPayment(order.id, method.paymentMethodId !== undefined
      ? { paymentId, source, amount: money, paymentMethodId: method.paymentMethodId, deductStockIfPartial }
      : { paymentId, source, amount: money, method: method.method, ...(method.walletProvider ? { walletProvider: method.walletProvider } : {}), deductStockIfPartial });
    if (result.success) {
      setOrder(result.data.order); setEditor(null);
      if (method.paymentMethodId !== undefined) {
        const listed = choices.state.kind === "loaded" ? choices.state.methods.find(candidate => candidate.id === method.paymentMethodId) : undefined;
        if (listed) setNames(previous => new Map(previous ?? []).set(paymentId, { kind: listed.kind, name: listed.name }));
      }
      setPaymentLine(isWaitingDue(result.data.order.stockDue) ? "waiting" : "recorded");
      if (source === "manual") manualPaymentId.current = null;
    }
    else {
      const failure = confirmPaymentFailure(result.error);
      setPaymentError(failure === "already_reviewed" ? t("paymentAlreadyReviewed") : failure === "unknown" ? t("paymentUnknownResult")
        : failure === "failed" ? t("paymentSaveError")
        : t("paymentExceedsBalanceServer", { amount: format(failure.balanceDue ?? order.balanceDue) }));
      // The order is reloaded below: closing the register sheet keeps it from offering «Registrar S/ 0.00».
      if (typeof failure === "object" && source === "manual") setEditor(null);
      if (failure !== "failed") { const refreshed = await readOrder(order.id); if (refreshed.success) setOrder(refreshed.data); }
    }
    setSavingPayment(null);
  }
  /** «Es este pago»: confirms the report with a read payment. A lost answer is never repeated; the order is read and shows what happened. */
  async function pickCandidate(paymentId: string, walletPaymentId: string) {
    if (!order || cancellationLock.current || writeBusy || order.cancelled) return;
    setSavingPayment(paymentId); setPaymentError(""); setPaymentLine(null);
    const outcome = await orders.confirmWithWalletPayment(order.id, paymentId, walletPaymentId);
    if (outcome.kind === "confirmed") {
      setOrder(outcome.order); setEditor(null); setRejection(null);
      void readOrder(order.id);
      setPaymentLine(isWaitingDue(outcome.order.stockDue) ? "waiting" : "walletConfirmed");
    } else if (outcome.kind === "unknown") {
      doubtRef.current = paymentId; setDoubtPaymentId(paymentId); setPaymentError(t("walletUnknown"));
      const fresh = await loadBoth(id);
      if (fresh.success) { setOrder(fresh.data.order); setOrderReview(fresh.data.review); settleDoubt(fresh.data.order); }
      else setError(translations.t('loadOrderError'));
    } else {
      setPaymentError(outcome.kind === "exceeds_balance" ? t("paymentExceedsBalanceServer", { amount: format(outcome.balanceDue ?? order.balanceDue) })
        : outcome.kind === "unavailable" ? t("walletUnavailable") : outcome.kind === "not_sent" ? t("walletNotSent")
        : outcome.kind === "already_reviewed" ? t("paymentAlreadyReviewed") : t("paymentSaveError"));
      if (outcome.kind === "unavailable") void loadCandidates(paymentId);
      if (outcome.kind === "already_reviewed" || outcome.kind === "exceeds_balance") { const refreshed = await readOrder(order.id); if (refreshed.success) setOrder(refreshed.data); }
    }
    setSavingPayment(null);
  }
  async function rejectReport(paymentId: string, reason: string) {
    if (!order || cancellationLock.current || writeBusy || order.cancelled) return;
    const trimmed = reason.trim();
    if (trimmed.length > 200) { setPaymentError(t("rejectReasonTooLong")); return; }
    setSavingPayment(paymentId); setPaymentError(""); setPaymentLine(null);
    const outcome = await orders.rejectPayment(order.id, paymentId, trimmed || null);
    if (outcome.kind === "rejected") { setOrder(outcome.order); setEditor(null); setRejection(null); }
    else {
      setPaymentError(t(outcome.kind === "already_reviewed" ? "paymentAlreadyReviewed" : outcome.kind === "order_cancelled" ? "rejectCancelled"
        : outcome.kind === "unknown" ? "paymentUnknownResult" : "paymentSaveError"));
      if (outcome.kind !== "failed") { const refreshed = await readOrder(order.id); if (refreshed.success) setOrder(refreshed.data); }
    }
    setSavingPayment(null);
  }
  async function voidPayment(paymentId: string) {
    if (!order || cancellationLock.current || writeBusy || order.cancelled) return;
    setSavingPayment(paymentId); setPaymentError(""); setPaymentLine(null);
    const result = await orders.voidPayment(order.id, paymentId);
    if (result.success) setOrder(result.data);
    else setPaymentError(t("paymentSaveError"));
    setSavingPayment(null);
  }
  /** Voiding returns the money to the balance, so it asks first naming the amount, the order and the buyer when there is one. */
  function askVoid(paymentId: string, amount: string) {
    if (!order || cancellationLock.current || writeBusy || order.cancelled) return;
    const buyer = order.buyer?.name?.trim();
    showConfirmation({ title: t("voidTitle", { amount }),
      description: buyer ? t("voidDescription", { number: order.number, buyer }) : t("voidDescriptionNoBuyer", { number: order.number }),
      confirmLabel: t("voidConfirm"), cancelLabel: t("voidKeep"), destructive: true, onConfirm: () => void voidPayment(paymentId) });
  }
  const endItemsEdit = (notice: ItemsNotice | null) => { setItemsDraft(null); setItemsNotice(notice); };
  function startItemsEdit(current: OrderAggregateResponse) {
    setItemsNotice(null); setVariantPricing(null); setItemsDraft(startItemsDraft(current));
    void loadVariantPricing(current.items.map(item => item.variantId)).then(prices => { if (currentScope.current === scope) setVariantPricing(prices); });
  }
  /** How a saved edit ended: the stored total is named when it differs from the estimate the seller saw. */
  function endSavedItemsEdit(saved: OrderAggregateResponse, estimate: Money | null) {
    const waiting = isWaitingDue(saved.stockDue);
    const differs = estimate !== null && !sameMoney(estimate, saved.total);
    setSavedTotal(money(saved.total.amount, saved.total.currency, locale));
    endItemsEdit(differs ? (waiting ? "savedWaitingTotal" : "savedTotal") : waiting ? "savedWaiting" : "saved");
  }
  /** A lost answer: reading the order tells whether the edit went through, nothing changed or somebody else changed the items. */
  async function verifyLostSave(orderId: string, base: string, lines: readonly ItemsLine[]) {
    setItemsNotice("doubt");
    const fresh = await readOrder(orderId);
    if (!fresh.success) { setItemsNotice("checkFailed"); return; }
    setOrder(fresh.data);
    const outcome = reconcileLostSave(lines, base, fresh.data);
    if (outcome === "saved") endSavedItemsEdit(fresh.data, null);
    else setItemsNotice(outcome === "unchanged" ? "offline" : "conflict");
  }
  async function itemsRefused(code: string, orderId: string, base: string, lines: readonly ItemsLine[]) {
    if (code === "ORDER_CHANGED") { setItemsNotice("conflict"); return; }
    if (code === "VARIANT_NOT_FOUND") { setItemsNotice("deactivated"); return; }
    if (code === "DELIVERY_LOCKED" || code === "ORDER_CANCELLED") {
      const fresh = await readOrder(orderId);
      if (!fresh.success) { setItemsNotice("checkFailed"); return; }
      setOrder(fresh.data);
      endItemsEdit(fresh.data.cancelled ? "saveCancelled" : fresh.data.deliveryStatus === "shipped" ? "saveShipped" : "saveDelivered");
      return;
    }
    if (lostAnswerCodes.has(code)) await verifyLostSave(orderId, base, lines);
    else setItemsNotice(code === "SERVICE_UNAVAILABLE" ? "offline" : code === "ORDER_NOT_FOUND" ? "notFound" : "failed");
  }
  async function saveItems() {
    if (!order || !itemsDraft || savingItems || cancellationLock.current) return;
    const lines = draftLines(itemsDraft);
    if (!lines || !isDraftDirty(itemsDraft)) return;
    sentLines.current = lines;
    setSavingItems(true); setItemsNotice(null);
    const estimate = estimatedDraftTotal(order, itemsDraft, variantPricing);
    const result = await orders.editOrderItems(order.id, { base: itemsDraft.base, lines });
    if (result.success) { setOrder(result.data.order); endSavedItemsEdit(result.data.order, estimate); }
    else await itemsRefused(result.error.code, order.id, itemsDraft.base, lines);
    setSavingItems(false);
  }
  async function reloadAfterConflict() {
    if (!order) return;
    const fresh = await readOrder(order.id);
    if (fresh.success) { setOrder(fresh.data); endItemsEdit(null); } else setItemsNotice("checkFailed");
  }
  async function fulfill(operation: "ship" | "deliver") {
    if (!order || cancellationLock.current || writeBusy || orderFulfillmentBlock(order, operation)) return;
    setFulfilling(operation); setFulfillmentError(""); setFulfillmentMessage(""); setPaymentLine(null);
    try {
      const result = await orders[operation](order.id);
      if (result.success) { setOrder(result.data); setFulfillmentMessage(t(`orderFulfillment.${operation}Saved`)); }
      else {
        setFulfillmentError(t(`orderFulfillment.${fulfillmentKey(operation, result.error.code)}`, { defaultValue: t("orderFulfillment.saveError") }));
        // The stock changed after the screen loaded: show the order as it is now.
        if (result.error.code === "INSUFFICIENT_STOCK") await reload(true);
      }
    } catch { setFulfillmentError(t("orderFulfillment.saveError")); }
    finally { setFulfilling(null); }
  }
  async function reschedule(day: string) {
    if (!order || cancellationLock.current || writeBusy) return;
    setRescheduling(true); setFulfillmentError(""); setFulfillmentMessage(""); setPaymentLine(null);
    try {
      const result = await orders.updateOrderShipping(order.id, { scheduledDispatchDate: day || null });
      if (result.success) setOrder(result.data);
      else setFulfillmentError(t("scheduledSaveError"));
    } catch { setFulfillmentError(t("scheduledSaveError")); }
    finally { setRescheduling(false); }
  }
  async function viewReceipt(imageId: string) {
    const result = await orders.receiptUrl(imageId);
    if (!result.success) { setPaymentError(t("receiptUnavailable")); return; }
    setReceiptUrl(result.data);
  }
  useFocusEffect(useCallback(() => {
    checkoutGeneration.current += 1;
    cancellationLock.current = false; setCancellation({ kind: "idle" }); setDetailRefreshFailed(false);
    setLinkRefresh(count => count + 1);
    if (companyId) void reload();
    return () => {
      checkoutGeneration.current += 1;
      if (notice?.id === id && loaded.current) clear();
    };
  }, [companyId, id, notice, clear, reload]));

  // The link is a read of the order's current brand-host URL, so it loads with the screen and again on every return (a subdomain may have been chosen meanwhile).
  const linkOrderId = order?.id;
  const linkCancelled = order?.cancelled ?? false;
  // The live region is Android-only, so VoiceOver gets the same text announced once when the line appears.
  useEffect(() => { if (paymentLine) AccessibilityInfo.announceForAccessibility(translations.t(paymentLine === "waiting" ? "paymentRecordedWaiting" : paymentLine === "walletConfirmed" ? "walletConfirmed" : "paymentRecorded")); }, [paymentLine]);
  useEffect(() => { if (copied) AccessibilityInfo.announceForAccessibility(translations.t("checkoutCopied")); }, [copied]);
  const linkCarried = !!carried;
  const saleSaved = !!order && notice?.id === order.id && notice.shownTotal.currency === order.total.currency && notice.shownTotal.amount === order.total.amount;
  // The live region speaks on Android; iOS needs the announcement, so each platform says it once.
  useEffect(() => { if (saleSaved && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(translations.t("saleSaved")); }, [saleSaved]);
  // Only an order that does not say whether the store has a link asks for it, and only while no load has said so.
  useEffect(() => {
    if (!linkOrderId || linkCancelled || linkCarried) return;
    const request = ++linkRequest.current;
    void (async () => {
      try {
        const result = await orders.enableOrderCheckout(linkOrderId);
        if (request !== linkRequest.current) return;
        setLinkResult({ orderId: linkOrderId, link: result.success ? { kind: "ready", url: result.data.url, sendUrl: null }
          : result.error.code === "SUBDOMAIN_REQUIRED" ? { kind: "subdomain_required" } : { kind: "error" } });
      } catch { if (request === linkRequest.current) setLinkResult({ orderId: linkOrderId, link: { kind: "error" } }); }
    })();
    return () => { linkRequest.current += 1; };
  }, [linkOrderId, linkCancelled, linkRefresh, linkCarried]);
  async function runCancellation(verify: boolean) {
    if (!order || cancellationBusy || cancellationLock.current || savingPayment || fulfilling) return;
    if (!verify && (cancellationBlocked || order.cancelled || order.status !== "active" || order.deliveryStatus !== "pending")) return;
    const generation = checkoutGeneration.current;
    const requestScope = scope;
    const isCurrent = () => generation === checkoutGeneration.current && requestScope === currentScope.current;
    cancellationLock.current = true;
    setCancellation({ kind: verify ? "verifying" : "submitting", orderId: order.id });
    setDetailRefreshFailed(false);
    setEditor(null);
    let confirmed = false;
    try {
      const result = await orders[verify ? "checkCancellation" : "cancelOrder"](order.id);
      if (!isCurrent()) return;
      if (!result.success) { setCancellation({ kind: "failed", error: result.error }); return; }
      const outcome = result.data;
      if (outcome.kind === "uncertain") { setCancellation(outcome); return; }
      setOrder(previous => previous?.id === outcome.order.id ? { ...previous, ...outcome.order } : previous);
      confirmed = outcome.kind === "cancelled";
      const refreshed = await readOrder(order.id);
      if (!isCurrent()) return;
      if (refreshed.success && refreshed.data.id === order.id && (outcome.kind !== "cancelled" ||
        (refreshed.data.cancelled && refreshed.data.status === "cancelled" && refreshed.data.deliveryStatus === "pending" && refreshed.data.deliveredAt === null && refreshed.data.completedAt === null))) {
        setOrder(refreshed.data); setError("");
      } else setDetailRefreshFailed(true);
      setCancellation(outcome.kind === "cancelled" ? { kind: "idle" } : { kind: "failed", error: {
        code: outcome.kind === "dispatched" ? "INVALID_TRANSITION" : "NETWORK_ERROR", message: "Cancellation not confirmed",
      } });
    } catch {
      if (isCurrent() && confirmed) { setDetailRefreshFailed(true); setCancellation({ kind: "idle" }); }
      else if (isCurrent()) setCancellation({ kind: "uncertain", orderId: order.id, cause: { code: "NETWORK_ERROR", message: "Cancellation unavailable" } });
    } finally { if (isCurrent()) cancellationLock.current = false; }
  }
  function confirmCancellation() {
    if (!order || writeBusy || cancellationLock.current) return;
    const requestScope = scope;
    const generation = checkoutGeneration.current;
    showConfirmation({ title: t("orderCancellation.title"), description: [t("orderCancellation.description"), ...(order.taxSubmissionLock ? [t("orderCancellation.taxSubmissionLive")] : [])].join("\n\n"),
      confirmLabel: t("orderCancellation.cancel"), cancelLabel: t("orderCancellation.keep"), destructive: true,
      onConfirm: () => { if (generation === checkoutGeneration.current && requestScope === currentScope.current) void runCancellation(false); } });
  }
  /** Opens the buyer's chat with the message written; a phone that cannot open it shows the notice and records nothing. */
  async function sendLink(sendUrl: string | null): Promise<boolean> {
    if (sendUrl === null) return false;
    setSendFailed(false);
    try { await Linking.openURL(sendUrl); return true; } catch { setSendFailed(true); return false; }
  }
  /** Takes the checkout link and records it, when the action really happened (a dismissed share sheet is not a link taken). */
  async function takeLink(action: LinkActionKind) {
    if (!order || checkoutLink.kind !== "ready") return;
    const url = checkoutLink.url;
    let taken = false;
    if (action === "copy") taken = await copyLink();
    else if (action === "open") taken = await openLink();
    else if (action === "send") taken = await sendLink(checkoutLink.sendUrl);
    else {
      const shared = await Share.share({ message: url }).catch(() => null);
      taken = shared !== null && shared.action !== Share.dismissedAction;
    }
    if (taken) void recordLinkAction(order.id, action);
  }
  // On an order open for messages with something to review, every link action goes through the review first.
  const needsReview = !!order && !order.cancelled && orderReview?.status.entry === "link" && orderReview.status.toReview;
  function requestLink(action: LinkActionKind) {
    if (itemsDraft || !order) return;
    if (needsReview) setReviewFlow({ origin: "link", action }); else void takeLink(action);
  }
  async function reloadForReview() {
    if (!order) return null;
    const fresh = await loadBoth(order.id);
    if (!fresh.success) return null;
    setOrder(fresh.data.order); setOrderReview(fresh.data.review);
    return fresh.data;
  }
  function reviewConfirmed(result: ConfirmOrderReviewResponse, shownTotal: Money) {
    const flow = reviewFlow;
    setReviewFlow(null);
    setOrder(result.order);
    if (result.changedMeanwhile.length > 0) {
      const text = meanwhileText(result.changedMeanwhile, money(result.total.amount, result.total.currency, locale), t);
      setMeanwhile(text);
      AccessibilityInfo.announceForAccessibility(text);
    } else if (!sameMoney(shownTotal, result.total)) {
      const text = t("orderReview.storedTotal", { total: money(result.total.amount, result.total.currency, locale) });
      setMeanwhile(text);
      AccessibilityInfo.announceForAccessibility(text);
    }
    void reload(true);
    if (flow?.origin === "link" && flow.action) void takeLink(flow.action);
  }
  async function applyUndo(messageId: string, onInDoubt: () => void): Promise<UndoOutcome> {
    if (!order) return { kind: "failed" };
    const outcome = await undoMessage(order.id, messageId, onInDoubt);
    if (outcome.kind === "done") { setOrder(outcome.order); setOrderReview(outcome.review); }
    else if (outcome.kind === "refused") void reload(true);
    return outcome;
  }
  function askUndo(row: OrderReviewResponse["messageRows"][number]) {
    if (undoing || itemsDraft) return;
    showConfirmation({ title: t("orderReview.undoTitle"), description: undoConfirmationLines(row.changes, t, row.pendings).join("\n"), confirmLabel: t("orderReview.undoConfirm"), cancelLabel: t("orderReview.undoKeep"), destructive: true,
      onConfirm: () => void (async () => {
        setUndoing(true); setUndoNotice(null);
        const outcome = await applyUndo(row.messageId, () => setUndoNotice({ text: t("orderReview.undoInDoubt"), tone: "polite" }));
        if (outcome.kind === "done") { setUndoNotice({ text: t("orderReview.undoDone"), tone: "polite" }); AccessibilityInfo.announceForAccessibility(t("orderReview.undoDone")); }
        else setUndoNotice({ text: outcome.kind === "refused" ? undoRefusalText(outcome.reason, row.changes, t) : t("orderReview.undoFailed"), tone: "alert" });
        setUndoing(false);
      })() });
  }
  async function showAllRows() {
    if (!order) return;
    allRows.current = true; setLoadingRows(true);
    const result = await orders.loadOrderReview(order.id, { allRows: true });
    if (result.success) setOrderReview(result.data);
    setLoadingRows(false);
  }
  if (state.status !== "ready") return null;
  if (loading) return <ScreenState status="loading" title={t('loadingOrder')} />;
  if (!order || error) return <ScreenState status="error" title={t('openOrderError')} description={error} onRetry={() => void reload()} />;

  const atDestination = order.delivery !== null && order.delivery.method !== 'store' && order.delivery.pricing.deliveryPayment === 'at_destination';
  const extraFee = order.delivery !== null && order.delivery.method !== 'store' ? order.delivery.pricing.extraFee : null;
  const estimatedItemsTotal = itemsDraft ? (() => { const withoutDelivery = subtract(order.deliveryCharge)(estimatedDraftTotal(order, itemsDraft, variantPricing)); const items = withoutDelivery.success ? subtract(order.extraFeeCharge)(withoutDelivery.data) : withoutDelivery; return items.success ? items.data : order.itemsTotal; })() : order.itemsTotal;
  const original = notice?.id === order.id ? notice.shownTotal : null;
  const difference = original?.currency === order.total.currency ? subtract(original)(order.total) : null;
  const changed = original && (original.currency !== order.total.currency || original.amount !== order.total.amount);
  const language = orderLanguage(state.company.country, i18n.language);
  const title = orderStatusLabel(order.status, language);
  const format = (value: { amount: number; currency: string }) => money(value.amount, value.currency, locale);
  const reports = order.payments.filter((payment) => payment.status === "reported");
  const hasPaid = order.paidAmount.amount > 0;
  // A confirmed payment is an advance when the running total after it (oldest first, in whole cents) still leaves a balance.
  const advanceIds = new Set<string>();
  order.payments.flatMap(payment => payment.status === "confirmed" && payment.amount ? [{ id: payment.id, at: payment.data.confirmedAt, cents: Math.round(payment.amount.amount * 100) }] : [])
    .sort((a, b) => a.at.localeCompare(b.at))
    .reduce((running, payment) => { const next = running + payment.cents; if (next < Math.round(order.total.amount * 100)) advanceIds.add(payment.id); return next; }, 0);
  const canEditItems = order.status === "active" && order.deliveryStatus === "pending" && !order.cancelled;
  const itemsLockedText = order.cancelled ? null : order.deliveryStatus === "pending" ? null : t(order.deliveryStatus === "shipped" ? "itemsEdit.lockedShipped" : "itemsEdit.lockedDelivered");
  const canEditDelivery = order.status === "active" && order.deliveryStatus === "pending" && !order.cancelled;
  const checkoutState = order.cancelled ? t("checkoutCancelled") : order.checkoutConfirmedAt ? t("checkoutConfirmed")
    : order.status === "active" && checkoutLink.kind !== "subdomain_required" ? t("checkoutPending") : null;
  const openPayments = () => {
    scroll.current?.scrollTo({ y: paymentPosition.current, animated: false });
  };
  const review = editor && editor !== "manual" ? editor : null;
  const openEditor = (value: NonNullable<typeof editor>) => { if (cancellationLock.current || writeBusy || order.cancelled) return; setPaymentError(""); setPaymentLine(null); setRejection(null); setEditor(value); if (value !== "manual") void loadCandidates(value.paymentId); };
  const closeEditor = () => { if (!savingPayment) { setEditor(null); setRejection(null); setPaymentError(""); } };
  const receiptViewer = receiptUrl ? <ReceiptViewer url={receiptUrl} closeLabel={t("closeReceipt")}
    onClose={() => setReceiptUrl(null)} onError={() => { setReceiptUrl(null); setPaymentError(t("receiptUnavailable")); }} /> : null;
  // The one main action is the next valid transition; when it is blocked the button stays disabled and says why.
  const nextOperation = order.deliveryStatus === "pending" ? (order.delivery?.method === "store" ? "deliver" : "ship") : order.deliveryStatus === "shipped" ? "deliver" : null;
  const nextBlock = nextOperation ? orderFulfillmentBlock(order, nextOperation) : null;
  const shortLines = shortStockLines(order);
  const nextReason = nextBlock && ["PAYMENT_REQUIRED", "STOCK_WAITING"].includes(nextBlock.code) ? nextBlock.code : null;
  const nextReasonText = !nextReason || !nextOperation ? null
    : nextReason === "STOCK_WAITING" ? t(`orderFulfillment.STOCK_WAITING_${nextOperation === "ship" ? "SHIP" : "DELIVER"}${shortLines.length ? "" : "_GENERIC"}`, { items: joinLabels(shortLines.map(line => line.label), t("listAnd")) })
    : t(`orderFulfillment.${fulfillmentKey(nextOperation, nextReason)}`);
  const stockLine = isWaitingDue(order.stockDue) ? t("stockWaiting") : order.stockDeducted ? t("stockDeducted") : order.stockDue?.kind === "deducting" ? t("stockDeducting") : t("stockPending");
  const cardStyle = { backgroundColor: theme.backgroundElement, borderColor: theme.border };
  // Cancelled and completed orders, and orders without a chat, show no marks and no review.
  const reviewShown = orderReview !== null && !order.cancelled && orderReview.status.entry !== "none" ? orderReview : null;
  const marks = reviewShown ? doubtsByItem(reviewShown) : new Map<string, never[]>();
  const counts = reviewShown ? countsText(reviewShown.status, t) : null;
  const reasonContext = { t, money: (amount: number) => money(amount, order.total.currency, locale) };
  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('backToOrders')} onPress={() => router.back()}
          style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? theme.backgroundSelected : 'transparent' }]}>
          <SymbolView name={{ ios: "chevron.left", android: "arrow_back" }} size={24} tintColor={theme.text} />
        </Pressable>
        <ThemedText accessibilityRole="header" style={styles.title}>{t("orderNumber", { number: order.number })}</ThemedText>
      </View>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.heading}>
          <View style={styles.row}>
            <ThemedText type="small" themeColor="textSecondary" accessibilityLabel={t('createdOn', { date: date(order.createdAt, locale) })}>
              {new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" }).format(new Date(order.createdAt))}
            </ThemedText>
            <StatusBadge label={title} tone={order.status === "cancelled" ? "neutral" : "success"} />
          </View>
          {order.source === "catalog" ? <ThemedText type="small" themeColor="textSecondary">{t('fromCatalog')}</ThemedText> : null}
          <OrderBuyerName buyer={order.buyer} buyerContact={order.buyerContact} source={order.source} labelled />
          {order.buyer?.name && order.buyer.phone ? <ThemedText type="small" themeColor="textSecondary" selectable>{formatPhone(order.buyer.phone)}</ThemedText> : null}
          <CurrentCustomerLine orderId={order.id} buyer={order.buyer} />
        </View>
        {order.cancelled ? <ThemedText accessibilityRole="alert">{t("orderCancellation.cancelled")}</ThemedText> : null}
        {cancellationBusy ? <ThemedText accessibilityRole="alert">{t(cancellation.kind === "verifying" ? "orderCancellation.verifying" : "orderCancellation.submitting")}</ThemedText> : null}
        {cancellation.kind === "failed" ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t(`orderCancellation.${cancellation.error.code}`, { defaultValue: t("orderCancellation.failed") })}</ThemedText> : null}
        {cancellation.kind === "uncertain" ? <ThemedText accessibilityRole="alert">{t("orderCancellation.uncertain")}</ThemedText> : null}
        {detailRefreshFailed ? <ThemedText accessibilityRole="alert">{t("orderCancellation.refreshFailed")}</ThemedText> : null}
        {cancellation.kind === "uncertain" || detailRefreshFailed ? <Button disabled={cancellationBusy} loading={cancellation.kind === "verifying"} onPress={() => void runCancellation(true)}>{t("orderCancellation.check")}</Button> : null}
        {reports.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={t('detailReports', { count: reports.length })} onPress={openPayments}
          style={({ pressed }) => [styles.receiptNotice, { backgroundColor: pressed ? theme.backgroundSelected : theme.warningSurface, borderColor: theme.border }]}>
          <SymbolView name={{ ios: "doc.text", android: "description" }} size={24} tintColor={theme.warning} />
          <ThemedText style={[styles.flex, { color: theme.warning }]}>{t('detailReports', { count: reports.length })}</ThemedText>
          <SymbolView name={{ ios: "chevron.right", android: "chevron_right" }} size={20} tintColor={theme.warning} />
        </Pressable> : null}
        {!order.cancelled && order.stockDue ? <View style={[styles.stockNotice, { backgroundColor: theme.warningSurface, borderColor: theme.border }]}>
          <SymbolView name={{ ios: "shippingbox", android: "inventory_2" }} size={24} tintColor={theme.warning} />
          <View style={styles.flex}>
            <ThemedText accessibilityRole="header" style={[styles.semibold, { color: theme.warning }]}>{isWaitingDue(order.stockDue) ? t("stockWaitingTitle") : t("stockDeductingTitle")}</ThemedText>
            {isWaitingDue(order.stockDue) ? shortLines.map(line => <ThemedText key={line.variantId} type="small" style={{ color: theme.warning }}>
              {t("stockWaitingLine", { name: line.label, quantity: line.quantity, available: line.available })}</ThemedText>) : null}
            <ThemedText type="small" style={{ color: theme.warning }}>{isWaitingDue(order.stockDue) ? t("stockWaitingHelp") : t("stockDeductingHelp")}</ThemedText>
          </View>
        </View> : null}
        {saleSaved ? <ThemedText accessibilityLiveRegion="polite" style={{ color: theme.success }}>{t("saleSaved")}</ThemedText> : null}
        {changed && original ? <View style={[styles.card, styles.section, { backgroundColor: theme.warningSurface, borderColor: theme.border }]}>
          <ThemedText type="subtitle" accessibilityRole="header">{t('reviewCharge')}</ThemedText>
          <ThemedText>{t('shownAtConfirmation', { amount: money(original.amount, original.currency, locale) })}</ThemedText>
          <ThemedText>{t('recordedTotalAmount', { amount: format(order.total) })}</ThemedText>
          {difference?.success ? <ThemedText>{t('amountDifference', { amount: money(difference.data.amount, order.total.currency, locale) })}</ThemedText> : null}
          <ThemedText type="small">{t('adjustCharge')}</ThemedText>
        </View> : null}
        {reviewShown ? <ReviewPoints points={reviewShown.points} money={reasonContext.money} /> : null}
        {reviewShown && reviewShown.status.entry === "detail" && reviewShown.status.toReview ? <View style={[styles.card, styles.section, cardStyle]}>
          {counts ? <ThemedText>{counts}</ThemedText> : null}
          <Button variant="secondary" disabled={!!itemsDraft} accessibilityHint={itemsDraft ? t("itemsEdit.saveFirst") : undefined} onPress={() => { if (!itemsDraft) setReviewFlow({ origin: "detail", action: null }); }}>{t("orderReview.open")}</Button>
        </View> : null}
        <View style={[styles.card, cardStyle]}>
          <View style={styles.productsHeader}>
            <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t('detailProducts', { count: order.items.reduce((sum, item) => sum + item.quantity, 0) })}</ThemedText>
            {canEditItems && !itemsDraft ? <Button variant="ghost" disabled={writeBusy} onPress={() => startItemsEdit(order)}>{t("itemsEdit.edit")}</Button> : null}
          </View>
          {itemsLockedText ? <ThemedText type="small" themeColor="textSecondary">{itemsLockedText}</ThemedText> : null}
          {!itemsDraft && itemsNotice && ["saved", "savedWaiting", "savedTotal", "savedWaitingTotal", "saveShipped", "saveDelivered", "saveCancelled"].includes(itemsNotice)
            ? <ThemedText accessibilityLiveRegion="polite">{t(`itemsEdit.${itemsNotice}`, { total: savedTotal })}</ThemedText> : null}
          {itemsDraft ? <OrderItemsEditor draft={itemsDraft} pricing={variantPricing} onChange={setItemsDraft} disabled={savingItems} format={(amount, currency) => money(amount, currency, locale)} /> : order.items.map((item, index) => {
            const note = mentionedPriceNote(item);
            const noteText = note ? t('mentionedPrice', { count: note.units, amount: money(note.amount, item.unitPrice.currency, locale) }) : null;
            const variant = Object.entries(item.variantAttributes).map(([key, value]) => `${key}: ${value}`).join(" · ");
            const doubt = marks.get(item.id)?.[0]?.change.decision;
            const doubtReason = doubt?.kind === "doubtful" ? lowerFirst(reasonText(doubt.reason, reasonContext)) : null;
            const plainLabel = [[item.productName, variant, item.sku ? `SKU ${item.sku}` : null, t('orderItemDetailLabel', { quantity: item.quantity, unit: format(item.unitPrice), subtotal: format(item.subtotal) })].filter(Boolean).join(", "), noteText].filter(Boolean).join(". ");
            const label = doubtReason ? t("orderReview.doubtOf", { item: plainLabel, reason: doubtReason }) : plainLabel;
            return <View key={item.id} accessible accessibilityLabel={label} style={[styles.product, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
            <View style={styles.productIdentity}>
              <ThemedText style={styles.semibold}>{item.productName}</ThemedText>
              {Object.entries(item.variantAttributes).length > 0 ? <ThemedText type="small" themeColor="textSecondary">{variant}</ThemedText> : null}
              {item.sku ? <ThemedText type="small" themeColor="textSecondary">SKU {item.sku}</ThemedText> : null}
              <ThemedText type="small" themeColor="textSecondary">{item.quantity} × {format(item.unitPrice)}</ThemedText>
              {noteText ? <ThemedText type="small" themeColor="textSecondary">{noteText}</ThemedText> : null}
              {doubtReason ? <><DoubtBadge /><ThemedText type="small" themeColor="textSecondary">{doubtReason}</ThemedText></> : null}
            </View>
            <ThemedText style={styles.amount}>{format(item.subtotal)}</ThemedText>
          </View>;
          })}
          <View style={[styles.paymentSummary, { borderColor: theme.border }]}>
            <MoneyRow label={t('detailSubtotal')} value={format(itemsDirty ? estimatedItemsTotal : order.itemsTotal)} />
            {order.deliveryCost === null && atDestination ? <MoneyRow label={t('detailShipping')} value={t('deliveryUnpriced')} /> : atDestination ? <View style={styles.moneyRow}>
              <View style={styles.moneyLabel}>
                <ThemedText themeColor="textSecondary">{t('detailShipping')}</ThemedText>
                <View style={styles.destinationMark}>
                  <SymbolView name={{ ios: 'banknote', android: 'payments' }} size={14} tintColor={theme.textSecondary} />
                  <ThemedText type="small" themeColor="textSecondary">{t('detailPaidAtDestination')}</ThemedText>
                </View>
              </View>
              <ThemedText style={styles.moneyValue}>{format(order.deliveryCost!)}</ThemedText>
            </View> : <MoneyRow label={t('detailShippingCharge')} value={format(order.deliveryCharge)} />}
            {extraFee ? extraFee.payment === 'at_destination' ? <View style={styles.moneyRow}>
              <View style={styles.moneyLabel}>
                <ThemedText themeColor="textSecondary">{extraFee.name}</ThemedText>
                <View style={styles.destinationMark}>
                  <SymbolView name={{ ios: 'banknote', android: 'payments' }} size={14} tintColor={theme.textSecondary} />
                  <ThemedText type="small" themeColor="textSecondary">{t('detailPaidAtDestination')}</ThemedText>
                </View>
              </View>
              <ThemedText style={styles.moneyValue}>{format(extraFee.amount)}</ThemedText>
            </View> : <MoneyRow label={extraFee.name} value={format(order.extraFeeCharge)} /> : null}
            {itemsDraft && itemsDirty ? <ThemedText type="small" themeColor="textSecondary">{t("itemsEdit.estimateNote")}</ThemedText> : null}
          </View>
        </View>
        {orderReview ? <MessageChangesBlock rows={orderReview.messageRows} moreRows={orderReview.moreRows} locale={locale} busy={undoing} disabledReason={itemsDraft ? t("itemsEdit.saveFirst") : null}
          onUndo={askUndo} onMore={() => void showAllRows()} loadingMore={loadingRows} /> : null}
        {undoNotice ? <ThemedText accessibilityRole={undoNotice.tone === "alert" ? "alert" : undefined} accessibilityLiveRegion="polite" style={undoNotice.tone === "alert" ? { color: theme.error } : undefined}>{undoNotice.text}</ThemedText> : null}
        <View onLayout={(event) => { paymentPosition.current = event.nativeEvent.layout.y; }} style={[styles.card, styles.section, cardStyle]}>
          <View style={styles.row}>
            <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t('payments')}</ThemedText>
            <PaymentBadge progress={paymentProgress(order)} format={amount => format({ amount, currency: order.total.currency })} />
          </View>
          <PaymentSummary total={format(order.total)} paid={format(order.paidAmount)} balance={format(order.balanceDue)} showPaid={hasPaid} />
          {paymentLine ? <ThemedText accessibilityLiveRegion="polite" style={paymentLine !== "waiting" ? { color: theme.success } : undefined}>{t(paymentLine === "waiting" ? "paymentRecordedWaiting" : paymentLine === "walletConfirmed" ? "walletConfirmed" : "paymentRecorded")}</ThemedText> : null}
          {reports.length > 0 && !order.cancelled ? <ThemedText type="small" style={{ color: theme.warning }}>{t('paymentToReview')}</ThemedText> : null}
          {order.overpaidAmount.amount > 0 ? <ThemedText type="small" style={{ color: theme.warning }}>{t('overpaid', { amount: format(order.overpaidAmount) })}</ThemedText> : null}
          {order.payments.map((payment) => {
            const receiptImageId = payment.status === "reported" ? payment.data.receiptImageId
              : payment.status === "rejected" ? payment.data.report.receiptImageId
              : payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.receiptImageId : null;
            const tag = payment.status === "reported" ? t('paymentTagReported') : payment.status === "voided" ? t('paymentTagVoided')
              : payment.status === "rejected" ? t('paymentTagRejected') : advanceIds.has(payment.id) ? t('advancePayment') : t('detailPaymentConfirmed');
            const method = payment.method === null ? undefined : names?.get(payment.id)?.name ?? paymentMethodLabel(t, payment);
            const when = date(payment.status === "reported" ? payment.data.reportedAt : payment.status === "rejected" ? payment.data.rejectedAt : payment.data.confirmedAt, locale);
            const amount = payment.amount ? format(payment.amount) : "—";
            // A payment read from a wallet notification shows its code; one confirmed by Yoyos says so, with the time of the payment.
            const wallet = payment.status === "confirmed" ? payment.data.walletPayment : undefined;
            const automatic = payment.status === "confirmed" && payment.data.confirmedBy.kind === "system";
            const code = wallet?.code ?? null;
            const lead = automatic ? (code ? t('walletAutoConfirmedWithCode', { code }) : t('walletAutoConfirmed')) : code ? t('walletCode', { code }) : null;
            const leadSpoken = automatic ? (code ? t('walletAutoConfirmedWithCodeSpoken', { code }) : t('walletAutoConfirmed')) : code ? t('walletCodeSpoken', { code }) : null;
            const time = automatic && wallet ? walletPaymentTime(t, wallet.occurredAt, locale) : when;
            return <View key={payment.id}>
              <PaymentRow method={method} amount={amount} tag={tag} meta={[lead, time].filter(Boolean).join("\n")}
                accessibilityLabel={[method, amount, tag, leadSpoken, time, receiptImageId ? t('viewReceipt') : null].filter(Boolean).join(", ")}
                onPress={receiptImageId ? () => void viewReceipt(receiptImageId) : undefined} />
              {payment.status === "rejected" && payment.data.reason ? <ThemedText type="small">{payment.data.reason}</ThemedText> : null}
              {payment.status === "reported" && !order.cancelled ? <Button variant="secondary" disabled={writeBusy} onPress={() => openEditor({ paymentId: payment.id, receiptImageId: payment.data.receiptImageId, notice: payment.data.amountMismatch })}>{t('detailReviewPayment')}</Button> : null}
              {payment.status === "confirmed" && !order.cancelled ? <Button variant="ghost" disabled={writeBusy} onPress={() => askVoid(payment.id, payment.amount ? format(payment.amount) : "")}>{t('voidPayment')}</Button> : null}
            </View>;
          })}
          {paymentError && !editor ? <ThemedText style={{ color: theme.error }} accessibilityRole="alert">{paymentError}</ThemedText> : null}
          {!order.cancelled && order.balanceDue.amount > 0 ? <Button disabled={writeBusy} onPress={() => openEditor("manual")}>{hasPaid ? t('collectBalance', { amount: format(order.balanceDue) }) : t('detailRegisterPayment')}</Button> : null}
        </View>
        {order.delivery || !order.cancelled ? <View style={[styles.card, styles.section, cardStyle]}>
          <View style={styles.productsHeader}>
            <ThemedText type="subtitle" accessibilityRole="header">{t('delivery')}</ThemedText>
            {/* The pill pins itself to the top of its parent; a wrapper lets the header center it. */}
            <View style={styles.flex}>{!order.cancelled ? <DeliveryBadge status={order.deliveryStatus} language={language} /> : null}</View>
            {canEditDelivery ? <Button disabled={writeBusy} variant="ghost" onPress={() => { setPaymentLine(null); router.push({ pathname: "/orders/delivery", params: { id: order.id } }); }}>{t(order.delivery ? 'editOrderDeliveryData' : 'assignOrderDeliveryData')}</Button> : null}
          </View>
          {!order.cancelled ? <>
            {canEditDelivery ? <OrderDayField row label={t('rowDispatch')} value={order.scheduledDispatchDate ?? ""} onChange={day => void reschedule(day)} />
              : <DeliveryRow symbol={deliveryRowSymbols.dispatch} label={t('rowDispatch')} value={order.scheduledDispatchDate ?? t('noScheduledDispatch')} muted={!order.scheduledDispatchDate} />}
          </> : null}
          {order.delivery ? <DeliveryRow symbol={deliveryRowSymbols.shipping} label={t('rowShipping')} expanded={deliveryOpen} onPress={() => setDeliveryOpen(!deliveryOpen)}
            value={shippingSummary(order.delivery.method === "store" ? { method: "store" } : order.delivery.method === "agency"
              ? { method: "agency", district: order.delivery.agency.location.district, province: order.delivery.agency.location.province }
              : { method: "home", district: order.delivery.destination.district })} />
            : canEditDelivery ? <ThemedText themeColor="textSecondary">{t('orderDeliveryUndefined')}</ThemedText> : null}
          {!order.cancelled && Platform.OS === "android" && order.delivery && order.delivery.method !== "store"
            ? <LabelRow id={order.id} number={order.number} /> : null}
          {canEditDelivery && order.paymentStatus === "pending" ? <ThemedText type="small" themeColor="textSecondary">{t('manualDeliveryWithoutPayment')}</ThemedText> : null}
          {order.delivery ? <>
            {deliveryOpen ? <View style={styles.section}>
              <ThemedText type="small" themeColor="textSecondary">{t('detailRecipient')}</ThemedText>
              <ThemedText selectable>{order.delivery.recipient.name} · {order.delivery.recipient.phone}</ThemedText>
              {order.delivery.recipient.identity.kind === "document" ? <ThemedText selectable>
                {documentTypeLabel(order.delivery.recipient.identity.documentType, language)}: {order.delivery.recipient.identity.document}
              </ThemedText> : null}
              {order.delivery.method === "store" ? <>
                <ThemedText>{order.delivery.pickupPoint.name}</ThemedText><ThemedText selectable>{order.delivery.pickupPoint.address}</ThemedText>
                {order.delivery.pickupPoint.instructions ? <ThemedText themeColor="textSecondary">{order.delivery.pickupPoint.instructions}</ThemedText> : null}
              </> : null}
              {order.delivery.method === "home" ? <>
                <ThemedText selectable>{order.delivery.destination.address}</ThemedText><ThemedText>{order.delivery.destination.district}</ThemedText>
                {order.delivery.destination.instructions ? <ThemedText themeColor="textSecondary">{order.delivery.destination.instructions}</ThemedText> : null}
              </> : null}
              {order.delivery.method === "agency" ? <>
                <ThemedText type="small" themeColor="textSecondary">{t('detailCourier')}</ThemedText><ThemedText selectable>{order.delivery.courier.name}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">{t('detailAgency')}</ThemedText>
                <ThemedText selectable>{order.delivery.agency.name}</ThemedText><ThemedText selectable>{order.delivery.agency.address}</ThemedText>
                <ThemedText>{order.delivery.agency.location.district}, {order.delivery.agency.location.province}</ThemedText>
              </> : null}
              <ThemedText type="small">{order.deliveryCost === null ? t('orderDeliveryUnpriced') : atDestination ? t('orderDeliveryAtDestination', { amount: format(order.deliveryCost) }) : t('orderDeliveryCharge', { amount: format(order.deliveryCharge) })}</ThemedText>
              {!canEditDelivery ? <ThemedText type="small" themeColor="textSecondary">{t('orderDeliveryLocked')}</ThemedText> : null}
            </View> : null}
          </> : null}
          {!order.cancelled ? <View style={styles.section}>
            {order.shippedAt ? <ThemedText type="small" themeColor="textSecondary">{t('shippedOn', { date: date(order.shippedAt, locale) })}</ThemedText> : null}
            {nextOperation && (!nextBlock || nextReason) ? <Button disabled={writeBusy || !!nextBlock} loading={fulfilling === nextOperation} onPress={() => void fulfill(nextOperation)}>{t(`orderFulfillment.${nextOperation}`)}</Button> : null}
            {nextReasonText ? <ThemedText type="small" themeColor="textSecondary" style={styles.center}>{nextReasonText}</ThemedText> : null}
            {fulfillmentError ? <ThemedText style={{ color: theme.error }} accessibilityRole="alert">{fulfillmentError}</ThemedText> : null}
            {fulfillmentMessage ? <ThemedText accessibilityRole="alert">{fulfillmentMessage}</ThemedText> : null}
          </View> : null}
        </View> : null}
        <View style={[styles.card, styles.section, cardStyle]}>
          <View><ThemedText style={styles.semibold} accessibilityRole="header">{t('checkoutTitle')}</ThemedText>
            {checkoutState ? <ThemedText type="small" themeColor="textSecondary">{checkoutState}</ThemedText> : null}</View>
          {!order.cancelled && checkoutLink.kind === "loading" ? <View style={styles.linkLoading} accessibilityRole="progressbar" accessibilityLabel={t('checkoutLoading')}>
            <ActivityIndicator color={theme.text} /><ThemedText type="small" themeColor="textSecondary">{t('checkoutLoading')}</ThemedText>
          </View> : null}
          {!order.cancelled && checkoutLink.kind === "ready" ? <>
            {needsReview ? <>
              <ThemedText>{t("orderReview.beforeLink")}</ThemedText>
              {counts ? <ThemedText type="small" themeColor="textSecondary">{counts}</ThemedText> : null}
            </> : <ThemedText type="small" selectable>{checkoutLink.url}</ThemedText>}
            {checkoutLink.sendUrl !== null && order.buyerContact?.phone ? <Button variant="secondary" disabled={!!itemsDraft} accessibilityLabel={t('sendLinkLabel', { phone: formatPhone(order.buyerContact.phone) })}
              onPress={() => requestLink("send")}>{t('sendLink')}</Button> : null}
            {sendFailed ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t('sendLinkFailed')}</ThemedText> : null}
            <Button variant="secondary" disabled={!!itemsDraft} onPress={() => requestLink("copy")}>{t('copyCheckoutLink')}</Button>
            <Button variant="secondary" disabled={!!itemsDraft} onPress={() => requestLink("share")}>{t('shareCheckoutLink')}</Button>
            <Button variant="secondary" disabled={!!itemsDraft} onPress={() => requestLink("open")}>{t('openCheckoutLink')}</Button>
            {meanwhile ? <ThemedText accessibilityLiveRegion="polite">{meanwhile}</ThemedText> : null}
            {itemsDraft ? <ThemedText type="small" themeColor="textSecondary">{t("itemsEdit.saveFirst")}</ThemedText> : null}
            {copied ? <ThemedText accessibilityLiveRegion="polite">{t('checkoutCopied')}</ThemedText> : null}
            <ThemedText type="small" themeColor="textSecondary">{t('checkoutHelp')}</ThemedText>
          </> : null}
          {!order.cancelled && checkoutLink.kind === "subdomain_required" ? <>
            <ThemedText>{t('checkoutSubdomainRequired')}</ThemedText>
            <Button variant="secondary" onPress={() => router.push("/settings/appearance?focus=catalog")}>{t('catalogGoToAppearance')}</Button>
          </> : null}
          {!order.cancelled && checkoutLink.kind === "error" ? <>
            <ThemedText accessibilityRole="alert">{t('checkoutLinkError')}</ThemedText>
            <Button variant="secondary" onPress={() => { setLinkResult(null); setLinkRefresh(count => count + 1); }}>{t('retry')}</Button>
          </> : null}
        </View>
        <View style={[styles.card, styles.section, cardStyle]}>
          <Disclosure label={t('detailInternal')} open={internalOpen} onPress={() => setInternalOpen(!internalOpen)} />
          {internalOpen ? <>
            <ThemedText type="small">{stockLine}</ThemedText>
            {order.sellerId ? <ThemedText type="small" themeColor="textSecondary" selectable>{t('detailSeller', { id: order.sellerId })}</ThemedText> : null}
            {order.completedAt ? <ThemedText type="small" themeColor="textSecondary">{t('completedOn', { date: date(order.completedAt, locale) })}</ThemedText> : null}
            {order.delivery ? <>
              <ThemedText type="small">{t('orderDeliveryCost', { amount: order.deliveryCost === null ? t('deliveryUnpriced') : format(order.deliveryCost) })}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">{order.delivery.recordedBy.kind === "seller" ? t('orderDeliverySeller', { id: order.delivery.recordedBy.userId }) : t('orderDeliveryBuyer')}</ThemedText>
            </> : null}
          </> : null}
        </View>
        {order.status === "active" && order.deliveryStatus === "pending" && !order.cancelled ?
          <Button variant="ghost" disabled={writeBusy} loading={cancellation.kind === "submitting"} onPress={confirmCancellation}>{t("orderCancellation.cancel")}</Button> : null}
      </ScrollView>
      {itemsDraft ? <View style={[styles.editBar, cardStyle]}>
        {itemsNotice && !["saved", "savedWaiting", "saveShipped", "saveDelivered", "saveCancelled"].includes(itemsNotice) ? <View style={styles.section}>
          <ThemedText type="small" accessibilityRole="alert">{t(`itemsEdit.${itemsNotice === "doubt" ? "inDoubt" : itemsNotice}`)}</ThemedText>
          {itemsNotice === "conflict" ? <Button variant="secondary" disabled={savingItems} onPress={() => showConfirmation({ title: t("itemsEdit.reloadTitle"), confirmLabel: t("itemsEdit.reloadConfirm"), cancelLabel: t("itemsEdit.reloadKeep"), destructive: true, onConfirm: () => void reloadAfterConflict() })}>{t("itemsEdit.reload")}</Button> : null}
          {itemsNotice === "checkFailed" ? <Button variant="secondary" onPress={() => void verifyLostSave(order.id, itemsDraft.base, sentLines.current)}>{t("itemsEdit.checkAgain")}</Button> : null}
        </View> : null}
        <ThemedText style={styles.semibold}>{itemsDirty ? t("itemsEdit.unsaved") : t("itemsEdit.editing")}</ThemedText>
        <View style={styles.editActions}>
          <View style={styles.flex}><Button variant="secondary" disabled={savingItems} onPress={() => itemsDirty ? confirmDiscardItems(() => endItemsEdit(null)) : endItemsEdit(null)}>{t("itemsEdit.discard")}</Button></View>
          <View style={styles.flex}><Button loading={savingItems} disabled={!itemsDirty || draftLines(itemsDraft) === null} onPress={() => void saveItems()}>{t("itemsEdit.save")}</Button></View>
        </View>
      </View> : null}
    </View>
    {review ? <ReceiptReviewModal key={review.paymentId} title={t('detailReviewPayment')} closeLabel={t('detailClose')} busy={writeBusy} error={paymentError}
      summary={t('balanceDue', { amount: format(order.balanceDue) })} rejectLabel={t('rejectPayment')} unavailableLabel={t('receiptUnavailable')}
      loadUrl={async () => { const result = await orders.receiptUrl(review.receiptImageId); return result.success ? result.data : null; }}
      rejection={rejection ? <RejectionForm busy={writeBusy} reason={rejection.reason}
        onChange={reason => setRejection({ reason })} onBack={() => { setRejection(null); setPaymentError(""); }}
        onConfirm={() => void rejectReport(review.paymentId, rejection.reason)} /> : null}
      notice={review.notice ? <AmountMismatchNotice notice={review.notice} total={order.total} format={format} locale={locale} /> : null}
      candidates={candidates ? <WalletCandidates state={candidates} amount={format(order.total)} locale={locale} disabled={writeBusy}
        onPick={walletPaymentId => void pickCandidate(review.paymentId, walletPaymentId)} onRetry={() => void loadCandidates(review.paymentId)} /> : null}
      editor={<PaymentEditor order={order} busy={writeBusy} format={format} received={review.notice?.amount ?? null} noticeProvider={review.notice?.provider ?? null} choices={choices}
        onConfirm={(amount, method, deduct) => void confirmPayment(review.paymentId, "buyer_report", amount, method, deduct)} />}
      onClose={closeEditor}
      onReject={() => { setPaymentError(""); setRejection({ reason: "" }); }} /> : null}
    {receiptViewer}
    {reviewFlow && orderReview ? <OrderReviewModal origin={reviewFlow.origin} order={order} review={orderReview} format={format}
      onClose={() => setReviewFlow(null)} onConfirmed={reviewConfirmed} onReload={reloadForReview} onUndo={applyUndo} /> : null}
    <PaymentRegisterSheet visible={editor === "manual"} choices={choices} balance={order.balanceDue.amount} currency={order.total.currency}
      format={amount => format({ amount, currency: order.total.currency })} busy={writeBusy} error={editor === "manual" ? paymentError : ""}
      stockOffer={amount => {
        const offered = offersPartialStockDeduction(order, amount !== null ? { amount, currency: order.total.currency } : null);
        return { offered, reason: offered || amount === null ? null : order.stockDeducted ? t('stockAlreadyDeducted') : t('stockWithFullPayment') };
      }}
      onClose={closeEditor}
      onSubmit={({ amount, deductStockIfPartial, ...method }) => {
        manualPaymentId.current ??= Crypto.randomUUID();
        void confirmPayment(manualPaymentId.current, "manual", amount, method, deductStockIfPartial);
      }} />
  </SafeAreaView></ThemedView>;
}

function ReceiptViewer({ url, closeLabel, onClose, onError }: { url: string; closeLabel: string; onClose: () => void; onError: () => void }) {
  const window = useWindowDimensions();
  const [ratio, setRatio] = useState<number | null>(null);
  const maxWidth = window.width - 32, maxHeight = window.height * 0.8;
  const width = ratio === null ? maxWidth : Math.min(maxWidth, maxHeight * ratio);
  const height = ratio === null ? maxHeight : width / ratio;
  return <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <View style={styles.receiptBackdrop}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.receiptFrame, { width, height }]}>
        <Image source={{ uri: url }} contentFit="contain" transition={150} style={styles.page}
          onLoad={event => { if (event.source.width > 0 && event.source.height > 0) setRatio(event.source.width / event.source.height); }}
          onError={onError} />
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} hitSlop={8} onPress={onClose}
        style={({ pressed }) => [styles.receiptClose, { top: Math.max(48, window.height * 0.04), opacity: pressed ? 0.7 : 1 }]}>
        <SymbolView name={{ ios: "xmark", android: "close" }} size={24} tintColor="#FFFFFF" />
      </Pressable>
    </View>
  </Modal>;
}

function LabelRow({ id, number }: { id: string; number: number }) {
  const { t } = useTranslation();
  const { open, active, show } = useDispatchPrint();
  // Like the order list: while a batch is in progress, open it instead of replacing it.
  return <DeliveryRow symbol={deliveryRowSymbols.label} label={t('rowLabel')} value={active ? t('dispatchViewBatch') : t('rowLabelPrint')} onPress={() => active ? show() : open([{ id, number }])} />;
}

function StatusBadge({ label, tone }: { label: string; tone: "neutral" | "success" | "warning" }) {
  const theme = useTheme();
  return <View style={[styles.badge, { backgroundColor: tone === "success" ? theme.successSurface : tone === "warning" ? theme.warningSurface : theme.secondary }]}>
    <ThemedText type="small" style={{ color: tone === "success" ? theme.success : tone === "warning" ? theme.warning : theme.textSecondary }}>{label}</ThemedText>
  </View>;
}

function MoneyRow({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return <View style={styles.moneyRow}>
    <ThemedText style={[styles.moneyLabel, strong && styles.semibold]} themeColor={strong ? 'text' : 'textSecondary'}>{label}</ThemedText>
    <ThemedText style={[styles.moneyValue, strong && styles.semibold]}>{value}</ThemedText>
  </View>;
}

function Disclosure({ label, description, open, onPress }: { label: string; description?: string; open: boolean; onPress: () => void }) {
  const theme = useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ expanded: open }} onPress={onPress}
    style={({ pressed }) => [styles.disclosure, { backgroundColor: pressed ? theme.backgroundSelected : 'transparent' }]}>
    <View style={styles.flex}><ThemedText style={styles.semibold}>{label}</ThemedText>
      {description ? <ThemedText type="small" themeColor="textSecondary">{description}</ThemedText> : null}</View>
    <SymbolView name={open ? { ios: "chevron.down", android: "expand_more" } : { ios: "chevron.right", android: "chevron_right" }} size={20} tintColor={theme.textSecondary} />
  </Pressable>;
}

const styles = StyleSheet.create({
  reviewBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.6)" },
  reviewCard: { alignSelf: "stretch", maxWidth: 600, marginHorizontal: 20, padding: 16, gap: 12, borderRadius: 20, overflow: "hidden" },
  reviewBody: { gap: 12 },
  reviewHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  reviewImage: { alignSelf: "stretch", borderRadius: 12, overflow: "hidden", alignItems: "center", justifyContent: "center" },
  receiptBackdrop: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.85)" },
  receiptFrame: { borderRadius: 12, overflow: "hidden" },
  receiptClose: { position: "absolute", right: 16, width: 48, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)" },
  productsHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  editBar: { gap: 8, padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  editActions: { flexDirection: "row", gap: 8 },
  page: { flex: 1 }, container: { flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" }, flex: { flex: 1 },
  content: { gap: 12, padding: 16, paddingTop: 4, paddingBottom: 32, maxWidth: 640, width: "100%", alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 4 },
  iconButton: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  title: { flex: 1, fontSize: 20, lineHeight: 28, fontWeight: "600" },
  heading: { gap: 8, paddingBottom: 4 }, row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6 },
  card: { padding: 16, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  paymentSummary: { gap: 8, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  center: { textAlign: "center" },
  linkLoading: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12 },
  stockNotice: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  receiptNotice: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  section: { gap: 10 },
  product: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8, paddingVertical: 12 },
  productIdentity: { flexGrow: 1, flexShrink: 1, flexBasis: 170, gap: 2 },
  semibold: { fontWeight: "600" }, amount: { fontWeight: "600", fontVariant: ["tabular-nums"], textAlign: "right" },
  moneyRow: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between", alignItems: "baseline", gap: 8 },
  destinationMark: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  moneyLabel: { flexGrow: 1, flexShrink: 1, flexBasis: 150 }, moneyValue: { textAlign: "right", fontVariant: ["tabular-nums"] },
  disclosure: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48, paddingVertical: 4, borderRadius: 6 },
  modalHeader: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  item: { gap: 4, paddingVertical: 12 },
});

function PaymentEditor({ order, busy, format, received, noticeProvider, choices, onConfirm }: { order: OrderAggregateResponse; busy: boolean; received: Money | null; noticeProvider: WalletProvider | null;
  choices: PaymentMethodChoices; format: (value: { amount: number; currency: string }) => string;
  onConfirm: (amount: string, method: PaymentSelection, deductStockIfPartial: boolean) => void }) {
  const { t } = useTranslation();
  const balance = order.balanceDue.amount;
  const prefill = received ? approvalPrefill(order.balanceDue, received).amount : balance;
  const [typed, setTyped] = useState<Pick<PaymentFieldsValue, "amount" | "deductStockIfPartial" | "selection">>({ amount: balance > 0 ? prefill.toFixed(2) : "", deductStockIfPartial: false, selection: null });
  // The preset follows the list: it may arrive after the form opens; once the seller chooses, her choice stays.
  const selection = selectionInList(choices.state, typed.selection) ?? presetSelection(choices.state, { kind: "approve", noticeProvider });
  const value: PaymentFieldsValue = { ...typed, selection };
  const amountNumber = Number(normalizeDecimalInput(value.amount));
  const showStock = offersPartialStockDeduction(order, value.amount.trim() && Number.isFinite(amountNumber) ? { amount: amountNumber, currency: order.total.currency } : null);
  const paid = balance <= 0;
  const problem = paid ? null : paymentAmountProblem(value.amount, balance, order.total.currency);
  const amountError = paymentAmountMessage(t, problem, format(order.balanceDue));
  const needsChoice = paymentChoiceReady(choices.state) && selection === null;
  return <View style={styles.section}>
    {paid ? <ThemedText accessibilityRole="alert">{t('paymentZeroBalance')}</ThemedText>
      : <PaymentFields value={value} onChange={setTyped} currency={order.total.currency} busy={busy} choices={choices} showStockOption={showStock} amountError={amountError}
        selectionError={needsChoice ? t('choosePaymentMethod') : ""} />}
    <Button disabled={busy || paid || problem !== null || selection === null} loading={busy} accessibilityHint={amountError || undefined}
      onPress={() => { if (selection) onConfirm(value.amount, selection, showStock && value.deductStockIfPartial); }}>{t('confirmPayment')}</Button>
  </View>;
}

/** Buyer-reported payment review: the receipt, the editable amount and method, and both decisions in one centered dialog. */
function ReceiptReviewModal({ title, closeLabel, summary, rejectLabel, unavailableLabel, busy, error, rejection, notice, candidates, editor, loadUrl, onClose, onReject }: {
  title: string; closeLabel: string; summary: string; rejectLabel: string; unavailableLabel: string; busy: boolean; error: string;
  rejection: React.ReactNode; notice: React.ReactNode; candidates: React.ReactNode; editor: React.ReactNode; loadUrl: () => Promise<string | null>; onClose: () => void; onReject: () => void }) {
  const theme = useTheme();
  const window = useWindowDimensions();
  const [image, setImage] = useState<{ url: string | null } | null>(null);
  const [ratio, setRatio] = useState<number | null>(null);
  const load = useRef(loadUrl);
  useEffect(() => { let active = true; void load.current().then(url => { if (active) setImage({ url }); }); return () => { active = false; }; }, []);
  const width = Math.min(window.width, 640) - 72, maxHeight = window.height * 0.36;
  const height = ratio === null ? Math.min(width * 1.6, maxHeight) : Math.min(width / ratio, maxHeight);
  return <Modal visible transparent animationType="fade" statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
    <KeyboardAvoidingView style={[styles.reviewBackdrop, rejection ? { justifyContent: "flex-start", paddingTop: window.height * 0.1 } : null]} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View style={[styles.reviewCard, { backgroundColor: theme.backgroundElement, maxHeight: window.height * 0.88 }]}>
        <View style={styles.reviewHeader}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{title}</ThemedText>
          <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} disabled={busy} hitSlop={8} onPress={onClose}
            style={({ pressed }) => [styles.iconButton, { opacity: pressed ? 0.6 : 1 }]}>
            <SymbolView name={{ ios: "xmark", android: "close" }} size={24} tintColor={theme.text} />
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.reviewBody}>
        {rejection ? <>{notice}{rejection}</> : <>
          <View style={[styles.reviewImage, { height, backgroundColor: theme.backgroundSelected }]}>
            {image?.url ? <Image source={{ uri: image.url }} contentFit="contain" transition={150} style={StyleSheet.absoluteFill}
              onLoad={event => { if (event.source.width > 0 && event.source.height > 0) setRatio(event.source.width / event.source.height); }}
              onError={() => setImage({ url: null })} /> : null}
            {image === null || (image.url && ratio === null) ? <ActivityIndicator color={theme.textSecondary} /> : null}
            {image && !image.url ? <ThemedText type="small" themeColor="textSecondary">{unavailableLabel}</ThemedText> : null}
          </View>
          <ThemedText style={styles.semibold}>{summary}</ThemedText>
          {notice}
          {candidates}
          {editor}
          <Button variant="secondary" disabled={busy} onPress={onReject}>{rejectLabel}</Button>
        </>}
        {error ? <ThemedText style={{ color: theme.error }} accessibilityRole="alert">{error}</ThemedText> : null}
        </ScrollView>
      </View>
    </KeyboardAvoidingView>
  </Modal>;
}

function RejectionForm({ reason, busy, onChange, onBack, onConfirm }: { reason: string; busy: boolean;
  onChange: (reason: string) => void; onBack: () => void; onConfirm: () => void }) {
  const { t } = useTranslation();
  return <View style={styles.section}>
    <ThemedText type="subtitle" accessibilityRole="header">{t('rejectTitle')}</ThemedText>
    <ThemedText>{t('rejectHelp')}</ThemedText>
    <Field disabled={busy}><FieldLabel>{t('rejectReason')}</FieldLabel>
      <Input value={reason} onChangeText={onChange} maxLength={200} multiline accessibilityLabel={t('rejectReason')} /></Field>
    <Button disabled={busy} loading={busy} onPress={onConfirm}>{t('rejectConfirm')}</Button>
    <Button variant="ghost" disabled={busy} onPress={onBack}>{t('rejectBack')}</Button>
  </View>;
}
