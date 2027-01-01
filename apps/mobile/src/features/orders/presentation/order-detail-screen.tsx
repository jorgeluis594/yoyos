/** @jsxImportSource react */
// THESIS: the state and the next step at a glance; approved order-detail option B (2026-12-21).
// OWN-WORLD: Caramelo sobrio, Inter, flat token surfaces, discreet borders and native symbols.
// STORY: read the state labels, send the link or print the label, check products, payment and delivery, act from the fixed bar.
// FIRST VIEWPORT: app bar with menu, state labels, buyer · date, two buttons, products; the bar holds the one primary action.
// FORM: .impeccable/mocks/pedido-movil b-* mocks; label-value rows, amounts alone in the right column.
// FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import type { PaymentSelection } from "@mobile/features/orders/domain/order-draft";
import type { PaymentNames } from "@mobile/features/orders/application/load-order-detail";
import { usePaymentMethods } from "@mobile/features/orders/presentation/use-payment-methods";
import type { CancellationRequestError, CancellationRecoveryError } from "@mobile/features/orders/application/cancel-order";
import { orderFulfillmentBlock } from "@shared/orders-fulfillment";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AccessibilityInfo, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import * as Crypto from "expo-crypto";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import { type Money, subtract } from "@shared/money";
import { sameDiscountValue, type FreeDeliveryLoss, type SellerDiscountLimit } from "@mobile/features/orders/domain/order-discounts";
import { DiscountSheet } from "@mobile/features/orders/presentation/discount-sheet";
import { useDiscountLimit } from "@mobile/features/orders/presentation/use-discount-limit";
import { askDiscountRefusal, askFreeDeliveryLoss } from "@mobile/features/orders/presentation/discount-dialogs";
import { sameMoney, type VariantPricingById } from "@mobile/features/orders/domain/order-estimates";
import { ok } from "@shared/functional";
import { offersPartialStockDeduction } from "@shared/orders-payment";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { ConfirmOrderReviewResponse, OrderReviewResponse } from "@shared/contracts/order-review";
import { orders } from "@mobile/features/orders/composition";
import { confirmPaymentFailure } from "@mobile/features/orders/application/order-operations";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useNotices } from "@mobile/features/notifications/composition";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useCan } from "@mobile/features/users/ui-composition";
import { useOrderResult } from "@mobile/features/orders/presentation/order-result";
import { orderLanguage } from "@mobile/features/orders/presentation/order-labels";
import { PaymentRegisterSheet } from "@mobile/features/orders/presentation/order-payment-parts";
import { WalletCandidates, type WalletCandidatesState } from "@mobile/features/orders/presentation/wallet-candidates";
import { AmountMismatchNotice, type AmountMismatchView } from "@mobile/features/orders/presentation/amount-mismatch-notice";
import { useDispatchPrint } from "@mobile/features/orders/presentation/dispatch-print-provider";
import { useCopyLink } from "@mobile/features/catalog/presentation/use-copy-link";
import { OrderItemsEditor, estimateDraft, estimatedDraftTotal, draftLines, isDraftDirty, reconcileLostSave, startItemsDraft, itemsDiscountCap, withItemsDiscount, withoutItemsDiscounts, type ItemsDraft, type ItemsLine } from "@mobile/features/orders/presentation/order-items-editor";
import { isWaitingDue, joinLabels, shortStockLines } from "@mobile/features/orders/presentation/order-stock";
import { MessageChangesFoot } from "@mobile/features/orders/presentation/message-changes-block";
import { OrderReviewModal } from "@mobile/features/orders/presentation/order-review-modal";
import { loadVariantPricing, recordLinkAction, undoMessage, type LinkActionKind, type UndoOutcome } from "@mobile/features/orders/presentation/order-review-actions";
import { countsText, doubtsByItem, meanwhileText, undoConfirmationLines, undoRefusalText } from "@mobile/features/orders/presentation/order-review-model";
import { ProductSearchSheet } from "@mobile/features/orders/presentation/product-search-sheet";
import { useOrderAddition } from "@mobile/features/orders/presentation/use-order-addition";
import { variantLabel, type PickerPlace } from "@mobile/features/orders/domain/variant-choice";
import { ReviewPoints } from "@mobile/features/orders/presentation/review-points";
import { ActionMenu, type ActionMenuAction } from "@mobile/components/ui/action-menu";
import { DetailCard } from "@mobile/features/orders/presentation/order-detail-card";
import { detailBarAction, documentButton, linkButtons, linkMenuActions, nextStep, type LinkButton, type OrderDocument } from "@mobile/features/orders/presentation/order-detail-bar";
import { TicketAction, type TicketParts } from "@mobile/features/tickets/ui-composition";
import { OrderDetailBottomBar } from "@mobile/features/orders/presentation/order-detail-bottom-bar";
import { OrderDetailCustomerCard } from "@mobile/features/orders/presentation/order-detail-customer-card";
import { OrderDetailDeliveryCard } from "@mobile/features/orders/presentation/order-detail-delivery-card";
import { PaymentEditor, ReceiptReviewModal, ReceiptViewer, RejectionForm } from "@mobile/features/orders/presentation/order-detail-dialogs";
import { OrderLinkActions, type CheckoutLinkState } from "@mobile/features/orders/presentation/order-detail-link-actions";
import { OrderDetailPaymentCard } from "@mobile/features/orders/presentation/order-detail-payment-card";
import { OrderDetailProductsCard } from "@mobile/features/orders/presentation/order-detail-products-card";
import { OrderDetailSummary } from "@mobile/features/orders/presentation/order-detail-summary";
import { OrderDetailTaxDocument } from "@mobile/features/orders/presentation/order-detail-tax-document";
import { useOrderTaxDocument } from "@mobile/features/orders/presentation/use-order-tax-document";
import { useTheme } from "@mobile/hooks/use-theme";
import translations from "@mobile/i18n";
import { normalizeDecimalInput } from "@mobile/shared/decimal-input";
import tokens from "../../../../../../docs/design-tokens.json";
import { salesTimeZone } from "@shared/orders-date";

const money = (amount: number, currency: string, locale: string) => new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
const date = (value: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: salesTimeZone }).format(new Date(value));

const menuIcons = {
  copy: { ios: "doc.on.doc", android: "content_copy" }, share: { ios: "square.and.arrow.up", android: "share" }, open: { ios: "arrow.up.right.square", android: "open_in_new" },
  internal: { ios: "info.circle", android: "info" }, cancel: { ios: "xmark.circle", android: "cancel" },
} as const;

/** Notices that arrive in a burst refresh the open order once, this long after the first. */
const noticeReloadWindowMs = 2000;

export type CancellationUiState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" | "verifying"; orderId: string }>
  | Readonly<{ kind: "failed"; error: CancellationRequestError }>
  | Readonly<{ kind: "uncertain"; orderId: string; cause: CancellationRecoveryError }>;

/** Both need one confirmed payment and both deduct stock, but the reason names the operation. */
const fulfillmentKey = (operation: "ship" | "deliver" | null, code: string) => operation === "ship" && code === "PAYMENT_REQUIRED" ? "SHIP_PAYMENT_REQUIRED"
  : operation === "deliver" && code === "INSUFFICIENT_STOCK" ? "DELIVER_INSUFFICIENT_STOCK" : code;

/** What the item edit tells the seller: the bar shows the failures while editing, the products card shows how an edit ended. */
type ItemsNotice = "saved" | "savedWaiting" | "savedTotal" | "savedWaitingTotal" | "saveShipped" | "saveDelivered" | "saveCancelled" | "conflict" | "offline" | "notFound" | "failed" | "doubt" | "checkFailed" | "deactivated";
const refusedCancellation = new Set<string>(["PERMISSION_DENIED", "ACCESS_DEACTIVATED", "FEATURE_OFF"]);
/** Answers that may have been lost after the request left: the order is read to know whether the edit went through. */
const lostAnswerCodes = new Set<string>(["NETWORK_ERROR", "SERVER_ERROR", "INTERNAL_ERROR", "INVALID_RESPONSE"]);

/** Each order has its own screen state: a link to another order must not keep the edit, review or notices of the one before. */
export default function OrderDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <OrderDetail key={id} />;
}

function OrderDetail() {
  const router = useRouter();
  const navigation = useNavigation();
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  const print = useDispatchPrint();
  const locale = i18n.language === 'pt-BR' ? 'pt-BR' : 'es-PE';
  const { id, noticeAt } = useLocalSearchParams<{ id: string; noticeAt?: string }>();
  const { state } = useAccess();
  const canCancelOrders = useCan("orders.cancel");
  const canSell = useCan("orders.sell");
  const { limit: discountLimit, refresh: refreshDiscountLimit } = useDiscountLimit();
  const canVoidPayments = useCan("payments.void");
  const canConfigure = useCan("settings.manage");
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
  const canSeeDocuments = useCan("sale_documents.issue");
  // Before the screen's own focus effects. Only a delivered order can have a document of its own.
  const taxDocument = useOrderTaxDocument(id, canSeeDocuments && order?.id === id && order.deliveryStatus === "delivered" && !order.cancelled,
    order ? `${order.status}:${order.balanceDue.amount}` : "");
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
  const [internalOpen, setInternalOpen] = useState(false);
  // Only opening the section moves the page; later content changes above it do not.
  const internalToShow = useRef(false);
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
  const sentOrderDiscount = useRef<ItemsDraft["discounts"]["order"]>(undefined);
  const [discountingOrder, setDiscountingOrder] = useState(false);
  const itemsDirty = itemsDraft !== null && isDraftDirty(itemsDraft);
  /** «Se agregó Polo premium · Negro · M.» after the last addition. */
  const [addedText, setAddedText] = useState<string | null>(null);
  const scope = `${state.status === "ready" ? state.user.id : ""}:${companyId}:${id}`;
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  const cancellationBusy = cancellation.kind === "submitting" || cancellation.kind === "verifying";
  const cancellationBlocked = cancellationBusy || cancellation.kind === "uncertain" || detailRefreshFailed;
  // A result belongs to the order it was read for, so another order never shows this one's link while its own loads.
  const carried = order?.checkoutLink ?? null;
  const checkoutLink: CheckoutLinkState = carried ?? (linkResult && linkResult.orderId === order?.id ? linkResult.link : { kind: "loading" });
  const [sendFailed, setSendFailed] = useState(false);
  /** The copy the system refused: the link shows to be selected by hand. */
  const [copyFailed, setCopyFailed] = useState(false);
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
  const addition = useOrderAddition(companyId, id, {
    onSaved: (saved, added) => {
      setOrder(saved); setItemsNotice(null);
      const line = saved.items.find(item => item.variantId === added.variantId);
      const text = t("productSearch.added", { name: line ? [line.productName, ...Object.values(line.variantAttributes)].join(" · ") : "" });
      setAddedText(text);
      AccessibilityInfo.announceForAccessibility(text);
      void reload(true);
    },
    onLocked: () => { void readOrder(id).then(fresh => {
      if (!fresh.success) { setAddedText(t("itemsEdit.failed")); return; }
      setOrder(fresh.data);
      endItemsEdit(fresh.data.cancelled ? "saveCancelled" : fresh.data.deliveryStatus === "shipped" ? "saveShipped" : "saveDelivered");
    }); },
  });
  // Photos are asked once per set of variants, not on every refresh; a failed read leaves the initials.
  const [photos, setPhotos] = useState<ReadonlyMap<string, string>>(new Map());
  const variantKey = order ? order.items.map(item => item.variantId).sort().join(",") : "";
  useEffect(() => {
    if (!variantKey) return;
    let current = true;
    void (async () => {
      try {
        const found = await orders.itemPhotos(id);
        if (current && found.success) setPhotos(found.data);
      } catch { /* A photo is decorative. */ }
    })();
    return () => { current = false; };
  }, [id, variantKey]);
  const searchPicker = useCallback((text: string, place: PickerPlace) => orders.searchPickerCatalog(text, place), []);
  const endItemsEdit = (notice: ItemsNotice | null) => { setItemsDraft(null); setItemsNotice(notice); };
  function startItemsEdit(current: OrderAggregateResponse) {
    addition.close(); setAddedText(null); setItemsNotice(null); setVariantPricing(null); setItemsDraft(startItemsDraft(current));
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
    const outcome = reconcileLostSave(lines, base, fresh.data, sentOrderDiscount.current);
    if (outcome === "saved") endSavedItemsEdit(fresh.data, null);
    else setItemsNotice(outcome === "unchanged" ? "offline" : "conflict");
  }
  async function itemsRefused(refusal: Readonly<{ code: string; discountLimit?: SellerDiscountLimit; freeDeliveryLoss?: FreeDeliveryLoss }>, orderId: string, base: string, lines: readonly ItemsLine[]) {
    const { code } = refusal;
    if (code === "DISCOUNTS_COVER_PRODUCTS" || code === "SELLER_DISCOUNT_LIMIT" || code === "INVALID_DISCOUNT") {
      refreshDiscountLimit();
      askDiscountRefusal(code, refusal.discountLimit, t, value => money(value.amount, value.currency, locale), () => setItemsDraft(draft => draft ? withoutItemsDiscounts(draft) : draft));
      return;
    }
    if (code === "FREE_DELIVERY_LOST" && refusal.freeDeliveryLoss) {
      askFreeDeliveryLoss(refusal.freeDeliveryLoss, !!order?.taxSubmissionLock, t, value => money(value.amount, value.currency, locale), () => void saveItems("accept"), () => {});
      return;
    }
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
  async function saveItems(freeDeliveryLoss: "refuse" | "accept" = "refuse") {
    if (!order || !itemsDraft || savingItems || cancellationLock.current) return;
    const lines = draftLines(itemsDraft);
    if (!lines || !isDraftDirty(itemsDraft)) return;
    sentLines.current = lines;
    const orderDiscount = itemsDraft.discounts.order;
    sentOrderDiscount.current = orderDiscount;
    setSavingItems(true); setItemsNotice(null);
    const estimate = estimatedDraftTotal(order, itemsDraft, variantPricing);
    const result = await orders.editOrderItems(order.id, { base: itemsDraft.base, lines, freeDeliveryLoss, ...(orderDiscount !== undefined ? { orderDiscount } : {}) });
    if (result.success) { setOrder(result.data.order); endSavedItemsEdit(result.data.order, estimate); }
    else await itemsRefused(result.error, order.id, itemsDraft.base, lines);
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
        const warehouse = result.error.code === "INSUFFICIENT_STOCK" ? order.place?.warehouse?.name : undefined;
        setFulfillmentError(t(`orderFulfillment.${fulfillmentKey(operation, result.error.code)}${warehouse ? "_IN" : ""}`, { warehouse, defaultValue: t("orderFulfillment.saveError") }));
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
      // A refusal by role or access already shows its notice and takes the new access.
      if (!result.success) { setCancellation(refusedCancellation.has(result.error.code) ? { kind: "idle" } : { kind: "failed", error: result.error }); return; }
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
    setCopyFailed(false);
    if (action === "copy") { taken = await copyLink(); setCopyFailed(!taken); }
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

  const format = (value: { amount: number; currency: string }) => money(value.amount, value.currency, locale);
  const language = orderLanguage(state.company.country, i18n.language);
  const estimate = itemsDirty && itemsDraft ? estimateDraft(order, itemsDraft, variantPricing) : null;
  const editedOrderDiscount = itemsDraft ? itemsDraft.discounts.order !== undefined ? itemsDraft.discounts.order : itemsDraft.stored?.order ?? null : null;
  const discountAuthor = state.user.name;
  // Who it is from as core will keep it: the stored giver while the value is the same, whoever saves otherwise.
  const storedGiver = itemsDraft?.stored?.order && editedOrderDiscount && sameDiscountValue(itemsDraft.stored.order.value, editedOrderDiscount.value)
    ? itemsDraft.stored.order.givenBy : { name: discountAuthor };
  const editedDiscountBy = editedOrderDiscount ? { ...editedOrderDiscount, givenBy: storedGiver } : null;
  const orderDiscountProducts = itemsDraft ? estimateDraft(order, itemsDraft, variantPricing)?.items : undefined;
  const units = (itemsDirty && itemsDraft ? draftLines(itemsDraft) ?? [] : order.items).reduce((sum, item) => sum + item.quantity, 0);
  const original = notice?.id === order.id ? notice.shownTotal : null;
  const difference = original?.currency === order.total.currency ? subtract(original)(order.total) : null;
  const changed = original && (original.currency !== order.total.currency || original.amount !== order.total.amount);
  const canEditItems = order.status === "active" && order.deliveryStatus === "pending" && !order.cancelled;
  const itemsLockedText = order.cancelled ? null : order.deliveryStatus === "pending" ? null : t(order.deliveryStatus === "shipped" ? "itemsEdit.lockedShipped" : "itemsEdit.lockedDelivered");
  const canEditDelivery = order.status === "active" && order.deliveryStatus === "pending" && !order.cancelled;
  const canCancel = canCancelOrders && order.status === "active" && order.deliveryStatus === "pending" && !order.cancelled;
  const confirmation = order.cancelled ? null : order.checkoutConfirmedAt ? t("orderDetail.buyerConfirmed")
    : order.status === "active" && checkoutLink.kind !== "subdomain_required" ? t("orderDetail.buyerPending") : null;
  const review = editor && editor !== "manual" ? editor : null;
  const openEditor = (value: NonNullable<typeof editor>) => { if (cancellationLock.current || writeBusy || order.cancelled) return; setPaymentError(""); setPaymentLine(null); setRejection(null); setEditor(value); if (value !== "manual") void loadCandidates(value.paymentId); };
  const closeEditor = () => { if (!savingPayment) { setEditor(null); setRejection(null); setPaymentError(""); } };
  const reviewPayment = (payment: Extract<OrderAggregateResponse["payments"][number], { status: "reported" }>) =>
    openEditor({ paymentId: payment.id, receiptImageId: payment.data.receiptImageId, notice: payment.data.amountMismatch });
  const receiptViewer = receiptUrl ? <ReceiptViewer url={receiptUrl} closeLabel={t("closeReceipt")}
    onClose={() => setReceiptUrl(null)} onError={() => { setReceiptUrl(null); setPaymentError(t("receiptUnavailable")); }} /> : null;
  // The next valid transition lives in the fixed bar; when it is blocked, Entrega says why.
  const next = nextStep(order);
  const shortLines = shortStockLines(order);
  // With branches, every stock sentence names the warehouse its figures come from; a cancelled order names none.
  const warehouse = order.cancelled ? undefined : order.place?.warehouse?.name;
  const nextReasonText = !next?.reason ? null
    : next.reason === "STOCK_WAITING" ? t(`orderFulfillment.STOCK_WAITING_${next.operation === "ship" ? "SHIP" : "DELIVER"}${!shortLines.length ? "_GENERIC" : warehouse ? "_IN" : ""}`, { items: joinLabels(shortLines.map(line => line.label), t("listAnd")), warehouse })
    : t(`orderDetail.delivery.needsPayment.${next.operation}`);
  const bar = itemsDraft ? null : detailBarAction(order);
  const pressBar = () => {
    if (!bar) return;
    if (bar.kind === "review") { const payment = order.payments.find(row => row.id === bar.paymentId); if (payment?.status === "reported") reviewPayment(payment); }
    else if (bar.kind === "collect") openEditor("manual");
    else void fulfill(bar.operation);
  };
  const stockLine = isWaitingDue(order.stockDue) ? t("stockWaiting") : order.stockDeducted ? t("stockDeducted") : order.stockDue?.kind === "deducting" ? t("stockDeducting") : t("stockPending");
  // A sale handed over at once has no delivery to show, only what the last fulfillment action answered.
  const deliveryShown = order.delivery !== null || (!order.cancelled && !!order.place?.warehouse) || (!order.cancelled && (order.deliveryStatus !== "delivered" || !!fulfillmentError || !!fulfillmentMessage));
  const cardStyle = { backgroundColor: theme.backgroundElement, borderColor: theme.border };
  // Cancelled and completed orders, and orders without a chat, show no marks and no review.
  const reviewShown = orderReview !== null && !order.cancelled && orderReview.status.entry !== "none" ? orderReview : null;
  const marks = reviewShown ? doubtsByItem(reviewShown) : new Map<string, never[]>();
  const counts = reviewShown ? countsText(reviewShown.status, t) : null;
  const reasonContext = { t, money: (amount: number) => money(amount, order.total.currency, locale) };
  // An in-store sale has its ticket first, also cancelled; otherwise the label when it can be printed (a batch in progress included).
  const canPrint = !order.cancelled && order.delivery !== null && order.delivery.method !== "store";
  const linkReady = !order.cancelled && checkoutLink.kind === "ready";
  const canSend = checkoutLink.kind === "ready" && checkoutLink.sendUrl !== null && !!order.buyerContact?.phone;
  const orderDocument: OrderDocument = order.inStore ? "ticket" : canPrint ? "label" : null;
  const shown = order.cancelled ? (orderDocument ? [documentButton(orderDocument)] : []) : linkButtons(orderDocument, canSend);
  const pressLink = (button: LinkButton) => { if (button === "print") { if (print.active) print.show(); else print.open([{ id: order.id, number: order.number }]); } else if (button !== "ticket") requestLink(button); };
  const menu: ActionMenuAction[] = [
    ...(linkReady && !itemsDraft ? linkMenuActions(shown).map(action => ({ id: action, icon: menuIcons[action], label: t(action === "copy" ? "copyCheckoutLink" : action === "share" ? "shareCheckoutLink" : "openCheckoutLink"), onSelect: () => requestLink(action) })) : []),
    { id: "internal", icon: menuIcons.internal, label: t("detailInternal"), onSelect: () => { if (internalOpen) scroll.current?.scrollToEnd({ animated: true }); else { internalToShow.current = true; setInternalOpen(true); } } },
    ...(canCancel && !writeBusy ? [{ id: "cancel", icon: menuIcons.cancel, label: t("orderCancellation.cancel"), destructive: true, onSelect: confirmCancellation }] : []),
  ];
  const attempt = addition.attempt;
  const doubtText = attempt?.kind === "in_doubt" ? t(attempt.verifying ? "productSearch.verifying" : "productSearch.inDoubt") : null;
  const doubtBlock = doubtText ? <>
    <ThemedText accessibilityRole="alert" accessibilityLiveRegion="polite">{doubtText}</ThemedText>
    {attempt?.kind === "in_doubt" && !attempt.verifying ? <Button variant="secondary" onPress={() => void addition.check()}>{t("itemsEdit.checkAgain")}</Button> : null}
  </> : null;
  const failure = attempt?.kind === "choosing" ? attempt.failure : null;
  const failureText = () => {
    if (!failure) return null;
    if (failure.kind === "not_sent") return t("productSearch.notSaved");
    return failure.code === "VARIANT_NOT_FOUND" ? t("productSearch.unavailable", { variant: failure.label }) : t("productSearch.refused");
  };
  // One block for the sheet and, with it closed, the card: a doubt, or else why the last press added nothing.
  const additionStatus = doubtBlock ?? (failure ? <ThemedText accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.error }}>{failureText()}</ThemedText> : null);
  const itemsDone = !itemsDraft && itemsNotice && ["saved", "savedWaiting", "savedTotal", "savedWaitingTotal", "saveShipped", "saveDelivered", "saveCancelled"].includes(itemsNotice)
    ? t(`itemsEdit.${itemsNotice}`, { total: savedTotal }) : null;
  const linkActions = (ticket: TicketParts | null) => <OrderLinkActions link={order.cancelled ? null : checkoutLink} buttons={shown} ticket={ticket}
    printLabel={print.active ? t("dispatchViewBatch") : t("orderDetail.print")}
    sendLabel={order.buyerContact?.phone ? t('sendLinkLabel', { phone: formatPhone(order.buyerContact.phone) }) : null}
    disabledReason={itemsDraft ? t("itemsEdit.saveFirst") : null} review={needsReview ? { counts } : null}
    copied={copied} copyFailedUrl={copyFailed && checkoutLink.kind === "ready" ? checkoutLink.url : null} sendFailed={sendFailed} meanwhile={meanwhile}
    onPress={pressLink} onRetry={() => { setLinkResult(null); setLinkRefresh(count => count + 1); }}
    onAppearance={canConfigure ? () => router.push("/settings/appearance?focus=catalog") : undefined} />;
  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('backToOrders')} onPress={() => router.back()}
          style={({ pressed }) => [styles.iconButton, { backgroundColor: pressed ? theme.backgroundSelected : 'transparent' }]}>
          <SymbolView name={{ ios: "chevron.left", android: "arrow_back" }} size={24} tintColor={theme.text} />
        </Pressable>
        <ThemedText accessibilityRole="header" style={[styles.title, styles.flex]}>{t("orderNumber", { number: order.number })}</ThemedText>
        <ActionMenu actions={menu} trigger="vertical" />
      </View>
      <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <OrderDetailSummary order={order} locale={locale} format={format} confirmation={confirmation}
          actions={order.inStore ? <TicketAction orderId={order.id}>{linkActions}</TicketAction> : linkActions(null)} />
        <OrderDetailTaxDocument {...taxDocument} />
        {order.cancelled ? <ThemedText accessibilityRole="alert">{t("orderCancellation.cancelled")}</ThemedText> : null}
        {cancellationBusy ? <ThemedText accessibilityRole="alert">{t(cancellation.kind === "verifying" ? "orderCancellation.verifying" : "orderCancellation.submitting")}</ThemedText> : null}
        {cancellation.kind === "failed" ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t(`orderCancellation.${cancellation.error.code}`, { defaultValue: t("orderCancellation.failed") })}</ThemedText> : null}
        {cancellation.kind === "uncertain" ? <ThemedText accessibilityRole="alert">{t("orderCancellation.uncertain")}</ThemedText> : null}
        {detailRefreshFailed ? <ThemedText accessibilityRole="alert">{t("orderCancellation.refreshFailed")}</ThemedText> : null}
        {cancellation.kind === "uncertain" || detailRefreshFailed ? <Button disabled={cancellationBusy} loading={cancellation.kind === "verifying"} onPress={() => void runCancellation(true)}>{t("orderCancellation.check")}</Button> : null}
        {!order.cancelled && order.stockDue ? <View style={[styles.stockNotice, { backgroundColor: theme.warningSurface, borderColor: theme.border }]}>
          <SymbolView name={{ ios: "shippingbox", android: "inventory_2" }} size={24} tintColor={theme.warning} />
          <View style={styles.flex}>
            <ThemedText accessibilityRole="header" style={[styles.semibold, { color: theme.warning }]}>{isWaitingDue(order.stockDue) ? warehouse ? t("stockWaitingTitleIn", { warehouse }) : t("stockWaitingTitle") : t("stockDeductingTitle")}</ThemedText>
            {isWaitingDue(order.stockDue) ? shortLines.map(line => <ThemedText key={line.variantId} type="small" style={{ color: theme.warning }}>
              {t("stockWaitingLine", { name: line.label, quantity: line.quantity, available: line.available })}</ThemedText>) : null}
            <ThemedText type="small" style={{ color: theme.warning }}>{isWaitingDue(order.stockDue) ? t("stockWaitingHelp") : warehouse ? t("stockDeductingHelpIn", { warehouse }) : t("stockDeductingHelp")}</ThemedText>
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
        {reviewShown ? <ReviewPoints points={reviewShown.points} money={reasonContext.money} place={{ kind: "detail" }} /> : null}
        {reviewShown && reviewShown.status.entry === "detail" && reviewShown.status.toReview ? <View style={[styles.card, styles.section, cardStyle]}>
          {counts ? <ThemedText>{counts}</ThemedText> : null}
          <Button variant="secondary" disabled={!!itemsDraft} accessibilityHint={itemsDraft ? t("itemsEdit.saveFirst") : undefined} onPress={() => { if (!itemsDraft) setReviewFlow({ origin: "detail", action: null }); }}>{t("orderReview.open")}</Button>
        </View> : null}
        <OrderDetailProductsCard order={order} format={format} reasonContext={reasonContext} doubts={marks}
          onEdit={canEditItems && !itemsDraft ? () => startItemsEdit(order) : undefined} editDisabled={writeBusy || addition.blocked} lockedText={itemsLockedText} notice={itemsDone ?? addedText}
          photos={photos} add={canEditItems && canSell && !itemsDraft ? { disabled: writeBusy || addition.blocked, onPress: () => { setAddedText(null); setItemsNotice(null); addition.open(); } } : undefined}
          addStatus={addition.sheetOpen ? null : additionStatus}
          editor={itemsDraft ? <OrderItemsEditor draft={itemsDraft} pricing={variantPricing} onChange={setItemsDraft} disabled={savingItems} authorName={discountAuthor} discountLimit={discountLimit} onDiscountOpen={refreshDiscountLimit} format={(amount, currency) => money(amount, currency, locale)} /> : null}
          foot={orderReview ? <MessageChangesFoot rows={orderReview.messageRows} moreRows={orderReview.moreRows} locale={locale} namesProduct={order.items.length > 1}
            busy={undoing} disabledReason={itemsDraft ? t("itemsEdit.saveFirst") : null} onUndo={askUndo} onMore={() => void showAllRows()} loadingMore={loadingRows} /> : null} />
        {undoNotice ? <ThemedText accessibilityRole={undoNotice.tone === "alert" ? "alert" : undefined} accessibilityLiveRegion="polite" style={undoNotice.tone === "alert" ? { color: theme.error } : undefined}>{undoNotice.text}</ThemedText> : null}
        <OrderDetailPaymentCard order={order} locale={locale} format={format} names={names} units={units} estimate={estimate}
          discountEdit={itemsDraft ? { discount: editedDiscountBy, disabled: savingItems,
            // Without a cap defined a seller gives no discount: only the one the order has can be edited.
            onPress: discountLimit?.kind !== "none" || editedDiscountBy ? () => { refreshDiscountLimit(); setDiscountingOrder(true); } : undefined } : undefined}
          line={paymentLine ? { text: t(paymentLine === "waiting" ? "paymentRecordedWaiting" : paymentLine === "walletConfirmed" ? "walletConfirmed" : "paymentRecorded"), success: paymentLine !== "waiting" } : null}
          error={paymentError && !editor ? paymentError : ""} busy={writeBusy} barPaymentId={bar?.kind === "review" ? bar.paymentId : null}
          onReceipt={imageId => void viewReceipt(imageId)} onReview={reviewPayment} onVoid={canVoidPayments ? askVoid : undefined}
          onCollect={bar?.kind === "fulfill" && !order.cancelled && order.balanceDue.amount > 0 ? () => openEditor("manual") : undefined} />
        {deliveryShown ? <OrderDetailDeliveryCard order={order} locale={locale} language={language} format={format}
          onEdit={canEditDelivery ? () => { setPaymentLine(null); router.push({ pathname: "/orders/delivery", params: { id: order.id } }); } : undefined} editDisabled={writeBusy}
          onReschedule={canEditDelivery ? day => void reschedule(day) : undefined} blockedReason={nextReasonText}
          status={<>
            {fulfillmentError ? <ThemedText style={{ color: theme.error }} accessibilityRole="alert">{fulfillmentError}</ThemedText> : null}
            {fulfillmentMessage ? <ThemedText accessibilityRole="alert">{fulfillmentMessage}</ThemedText> : null}
          </>} /> : null}
        <OrderDetailCustomerCard order={order} />
        {internalOpen ? <DetailCard title={t("detailInternal")} onLayout={event => {
          if (!internalToShow.current) return;
          internalToShow.current = false;
          const y = event.nativeEvent.layout.y;
          requestAnimationFrame(() => scroll.current?.scrollTo({ y, animated: true }));
        }}>
          <ThemedText type="small">{stockLine}</ThemedText>
          {order.sellerId ? <ThemedText type="small" themeColor="textSecondary" selectable>{t('detailSeller', { id: order.sellerId })}</ThemedText> : null}
          {order.completedAt ? <ThemedText type="small" themeColor="textSecondary">{t('completedOn', { date: date(order.completedAt, locale) })}</ThemedText> : null}
          {order.delivery ? <>
            <ThemedText type="small">{t('orderDeliveryCost', { amount: order.deliveryCost === null ? t('deliveryUnpriced') : format(order.deliveryCost) })}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">{order.delivery.recordedBy.kind === "seller" ? t('orderDeliverySeller', { id: order.delivery.recordedBy.userId }) : t('orderDeliveryBuyer')}</ThemedText>
          </> : null}
          <Button variant="ghost" onPress={() => setInternalOpen(false)}>{t("orderDetail.internalHide")}</Button>
        </DetailCard> : null}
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
      </View> : bar ? <OrderDetailBottomBar action={bar} format={format} busy={writeBusy} loading={bar.kind === "fulfill" && fulfilling === bar.operation} onPress={pressBar} /> : null}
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
        amountUnknown={order.payments.some(payment => payment.id === review.paymentId && payment.status === "reported" && payment.data.productsAddedAfterReport === true)}
        onConfirm={(amount, method, deduct) => void confirmPayment(review.paymentId, "buyer_report", amount, method, deduct)} />}
      onClose={closeEditor}
      onReject={() => { setPaymentError(""); setRejection({ reason: "" }); }} /> : null}
    {receiptViewer}
    {addition.sheetOpen ? <ProductSearchSheet place={{ orderId: order.id }} search={searchPicker} format={format} unavailable={addition.unavailable}
      blocked={addition.blocked} saving={attempt?.kind === "saving"} onClose={addition.close} onAdd={(product, variant, quantity) => void addition.add(variant.id, quantity, variantLabel(product, variant))}
      status={additionStatus} /> : null}
    {discountingOrder && itemsDraft && orderDiscountProducts ? <DiscountSheet target={{ kind: "order", products: orderDiscountProducts }} current={editedOrderDiscount} cap={itemsDiscountCap(itemsDraft, variantPricing, discountLimit, null)} format={format}
      onApply={discount => { setItemsDraft(withItemsDiscount(itemsDraft, null, discount)); setDiscountingOrder(false); }}
      onRemove={() => { setItemsDraft(withItemsDiscount(itemsDraft, null, null)); setDiscountingOrder(false); }} onClose={() => setDiscountingOrder(false)} /> : null}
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

const styles = StyleSheet.create({
  editBar: { gap: 8, padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  editActions: { flexDirection: "row", gap: 8 },
  page: { flex: 1 }, container: { flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" }, flex: { flex: 1 },
  content: { gap: 12, padding: 16, paddingTop: 4, paddingBottom: 32, maxWidth: 640, width: "100%", alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, paddingVertical: 4 },
  iconButton: { minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 6 },
  title: { fontSize: 20, lineHeight: 28, fontWeight: "600" },
  card: { padding: 16, borderRadius: tokens.radius.card, borderWidth: tokens.sizing.borderWidth },
  stockNotice: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  section: { gap: 10 },
  semibold: { fontWeight: "600" },
});
