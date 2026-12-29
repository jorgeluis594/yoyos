import { OrderItemsCard } from "@mobile/features/orders/presentation/order-items-card";
import { estimatedDeliveryCharge, estimatedExtraFeeCharge } from "@mobile/features/orders/domain/order-estimates";
import { ProductPickerSheet } from "@mobile/features/orders/presentation/product-picker-sheet";
import { OrderCustomerCard } from "@mobile/features/orders/presentation/order-customer-card";
import { usePaymentMethods } from "@mobile/features/orders/presentation/use-payment-methods";
import { paymentChoiceReady } from "@mobile/features/orders/domain/payment-method-choice";
import { OrderPaymentCard } from "@mobile/features/orders/presentation/order-payment-card";
import { usePendingOrders } from "@mobile/features/orders/presentation/pending-order-sync-provider";
import { recipientPhoneInvalid } from "@mobile/features/orders/presentation/delivery-fields";
import { DeliveryForm, useDeliveryQuotation } from "@mobile/features/orders/presentation/delivery-form/delivery-form";
import { deliverySettings } from "@mobile/features/delivery-settings";
import type { DeliveryQuotation } from "@mobile/features/delivery-settings";
import { deliveryModel, emptyDeliveryValues, missingData, ratedAssignment, shortDispatchDay, type DeliveryErrors, type DeliveryFormContext, type OrderDeliveryFormValues } from "@mobile/features/orders/presentation/order-delivery-form";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { savedPhoneForForm } from "@shared/phone";
import { deliveryStatusLabel, orderLanguage } from "@mobile/features/orders/presentation/order-labels";
import { useDispatchPrint } from "@mobile/features/orders/presentation/dispatch-print-provider";
import { DeliveryBadge, DeliveryRow, OptionSheet, deliveryRowSymbols, useShippingSummary } from "@mobile/features/orders/presentation/order-delivery-parts";
import type { Result } from "@shared/result";
import { add, subtract, type Money } from "@shared/money";
import { freeDeliveryFor, priceLine } from "@shared/discounts";
import { DiscountSheet } from "@mobile/features/orders/presentation/discount-sheet";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { useDiscountLimit } from "@mobile/features/orders/presentation/use-discount-limit";
import { askDiscountRefusal } from "@mobile/features/orders/presentation/discount-dialogs";
import { discountRefusalLine, lineMark, manualDetail, sellerCapFor, type DiscountTarget } from "@mobile/features/orders/presentation/discount-model";
import { ok } from "@shared/functional";
import { useEffect, useRef, useState } from "react";
import { SymbolView } from "expo-symbols";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { usePreventRemove } from "expo-router/react-navigation";
import * as Crypto from "expo-crypto";
import * as Network from "expo-network";
import { z } from "zod";
import { orderCatalogSchema } from "@shared/contracts/orders";
import { orders } from "@mobile/features/orders/composition";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { OrderDayField } from "@mobile/features/orders/presentation/order-day-field";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useCan } from "@mobile/features/users/ui-composition";
import { SaleBranchLine, useSaleBranch } from "@mobile/features/branches/sale-ui-composition";
import { addDraftItem, catalogVariantPricing, withShownStock, changeDraftQuantity, newDraftItem, draftPaidAmount, emptyOrderDraft, exceedsShownStock, paymentsDeductStock, prepareOrder, removeDraftItem, draftDiscountsCover, regularPriceOf, removeDraftDiscounts, summarizeDraft, withDraftDiscount, type RatedDeliveryAssignment,
  type OrderDraft, type OrderDraftItem } from "@mobile/features/orders/domain/order-draft";
import { isHeldSale, type PendingOrderConfirmation, type ConfirmOrderOutcome, type ConfirmOrderError } from "@mobile/features/orders/application/order-operations";
import { useOrderDraft } from "@mobile/features/orders/presentation/order-draft-guard";
import { useOrderResult } from "@mobile/features/orders/presentation/order-result";
import { useTheme } from "@mobile/hooks/use-theme";
import translations from "@mobile/i18n";
import { countryCurrencies } from "@shared/country";

type Catalog = z.infer<typeof orderCatalogSchema>;
const money = (amount: number, currency: string, locale: string) => new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
const errorKeys: Record<string, string> = {
  TOTAL_CHANGED: 'orderDeliveryPriceChanged', RATE_UNAVAILABLE: 'orderDeliveryRateUnavailable', INVALID_DELIVERY_RATE: 'orderDeliveryRateUnavailable', INVALID_DISTRICT: 'invalidHomeDestination',
  INSUFFICIENT_STOCK: 'insufficientStock', VARIANT_NOT_FOUND: 'variantNotFound',
  CURRENCY_MISMATCH: 'currencyMismatch',
  INVALID_ORDER: 'invalidOrder', PAYMENT_EXCEEDS_BALANCE: 'newSalePaymentsOverTotal', INVALID_PAYMENT: 'invalidOrder', PAYMENT_METHOD_NOT_FOUND: 'paymentMethodNotFound', PAYMENT_REQUIRED: 'immediateRequirements',
  DELIVERY_UNAVAILABLE: 'orderDeliveryUnavailable', DELIVERY_METHOD_DISABLED: 'orderDeliveryDisabled', PENDING_STORAGE_UNAVAILABLE: 'pendingStorageUnavailable',
  INVALID_PENDING_DATA: 'invalidPendingData', PENDING_CONFIRMATION: 'pendingConfirmation',
  BRANCH_REQUIRED: 'saleBranch.choose', BRANCH_NOT_ALLOWED: 'saleBranch.noLongerThere',
  INVALID_DISCOUNT: 'orderDiscounts.invalidText', DISCOUNTS_COVER_PRODUCTS: 'orderDiscounts.coverText',
};
const discountCodes = ["INVALID_DISCOUNT", "DISCOUNTS_COVER_PRODUCTS", "SELLER_DISCOUNT_LIMIT"];

export default function NewOrderScreen() {
  const { state } = useAccess();
  return state.status === "ready" ? <CompanyOrderScreen key={`${state.company.id}:${state.user.id}`} /> : null;
}

function CompanyOrderScreen() {
  const router = useRouter();
  const theme = useTheme();
  const scroll = useRef<ScrollView>(null);
  const { t, i18n } = useTranslation();
  const locale = i18n.language === 'pt-BR' ? 'pt-BR' : 'es-PE';
  const navigation = useNavigation();
  const network = Network.useNetworkState();
  const { state } = useAccess();
  const canConfigure = useCan("settings.manage");
  const { limit: discountLimit, refresh: refreshDiscountLimit } = useDiscountLimit();
  // Without a cap defined a seller gives no discount: only the ones the sale has can be edited, to lower or remove them.
  const canGiveDiscount = discountLimit?.kind !== "none";
  const errorKey = (code: string) => code === "DELIVERY_METHOD_DISABLED" && !canConfigure ? "orderDeliveryDisabledAskAdmin" : errorKeys[code];
  const { dirty, setDirty, discardVersion } = useOrderDraft();
  const { show } = useOrderResult();
  const { open: openPrint } = useDispatchPrint();
  const [draft, setDraft] = useState<OrderDraft>(emptyOrderDraft);
  const [stage, setStage] = useState<"products" | "review">("products");
  const [reviewingOrder, setReviewingOrder] = useState(false);
  const saleBranch = useSaleBranch(draft.kind === "items" || reviewingOrder);
  const branchId = saleBranch.branch?.id;
  const { reset: resetBranch, refuse: refuseBranch } = saleBranch;
  /** The read of the branch's units that failed, to say so and ask again. */
  const [failedStockRead, setFailedStockRead] = useState("");
  const [stockAttempt, setStockAttempt] = useState(0);
  const [search, setSearch] = useState("");
  const [catalog, setCatalog] = useState<Catalog>([]);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [selected, setSelected] = useState<Catalog[number] | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [shippingCollapsed, setShippingCollapsed] = useState(false);
  const { pending, refresh: refreshPending, trigger: syncPending } = usePendingOrders();
  const [reviewingId, setReviewingId] = useState("");
  /** Whose discount is being typed: a line's `variantId`, or null for the order's. */
  const [discounting, setDiscounting] = useState<Readonly<{ variantId: string | null }> | null>(null);
  /** The sale under review was refused for its discounts, which are marked. */
  const [discountRefused, setDiscountRefused] = useState(false);
  const [discarded, setDiscarded] = useState(false);
  const [unavailableVariants, setUnavailableVariants] = useState<readonly string[]>([]);
  const [unavailableLabels, setUnavailableLabels] = useState<Readonly<Record<string, string>>>({});
  const [checking, setChecking] = useState(false);
  const [queuedNotice, setQueuedNotice] = useState<false | "sale" | "label">(false);
  const [sending, setSending] = useState<false | "save" | "ship" | "label">(false);
  const [settings, setSettings] = useState<DeliverySettingsResponse | null>(null);
  const [initialDelivery, setInitialDelivery] = useState<OrderDeliveryFormValues | null>(null);
  /** The day noted by hand in the «Despacho» row; a day picked or preselected in the delivery form is not one. */
  const [notedDay, setNotedDay] = useState<string | null>(null);
  /** Saving was asked with the delivery incomplete: its fields say what is missing. */
  const [deliveryAsked, setDeliveryAsked] = useState(false);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const saving = useRef(false);
  const [error, setError] = useState("");
  const [problemVariantId, setProblemVariantId] = useState<string | null>(null);
  const [problemCode, setProblemCode] = useState<string | null>(null);
  const leaveAllowed = useRef(false);
  const version = useRef(discardVersion);
  const companyId = state.status === "ready" ? state.company.id : "";
  // Only rendered with a ready session.
  const companyCountry = (state.status === "ready" ? state.company.country : undefined)!;
  const activeCompany = useRef(companyId);
  const choices = usePaymentMethods(companyId);
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const productTotal = prepareOrder({ ...draft, payments: undefined, ratedDelivery: undefined });
  const districtCode = initialDelivery?.districtCode ?? "";
  const canQuote = !!initialDelivery && !!settings && !!districtCode && (settings.home.enabled || settings.agency.enabled);
  const { quotation, quoting, quoteError } = useDeliveryQuotation({ enabled: canQuote, districtCode,
    requestKey: `${companyId}/${districtCode}/${quoteAttempt}/${settings?.version}` });
  const context: DeliveryFormContext | null = settings ? { saved: null, baseDay: notedDay, baseTransit: null, settings, quotation } : null;
  const model = initialDelivery && context ? deliveryModel(initialDelivery, context) : null;
  const method = model?.method ?? null;
  const deliveryEnabled = !!method && !!settings?.[method].enabled;
  const selectedRate = model?.rate ?? null;
  const currencyOfDelivery = productTotal.success ? productTotal.data.shownTotal.currency : countryCurrencies[companyCountry];
  const freeFor = (rate: DeliveryQuotation["rates"][number]) => !!productTotal.success && !!freeDeliveryFor({ offers: quotation?.freeDeliveries ?? [], kept: null,
    products: productTotal.data.shownTotal, zoneId: rate.zoneId ?? null, cost: rate.price, payment: rate.deliveryPayment });
  const given = method !== "store" && deliveryEnabled && selectedRate && productTotal.success ? freeDeliveryFor({ offers: quotation?.freeDeliveries ?? [], kept: null,
    products: productTotal.data.shownTotal, zoneId: selectedRate.zoneId ?? null, cost: selectedRate.price, payment: selectedRate.deliveryPayment }) : null;
  const phoneInvalid = !!initialDelivery && recipientPhoneInvalid({ method, phone: initialDelivery.phone });
  const ratedDelivery = initialDelivery && model && !quoting && !phoneInvalid ? ratedAssignment(initialDelivery, model, currencyOfDelivery) ?? undefined : undefined;
  const deliveryErrors: DeliveryErrors = deliveryAsked && initialDelivery && model && !ratedDelivery
    ? { ...missingData(initialDelivery, model), ...(phoneInvalid ? { phone: "invalidOrderDelivery" } : {}) } : {};
  // A sale handed over on saving has nothing to dispatch, so it shows and keeps no day.
  const day = draft.deliverImmediately ? null : model ? model.day : notedDay;
  // Only the explicit ship action sends shipImmediately; a draft restored from a refused sale never carries it.
  const { scheduledDispatchDate: _restoredDay, ...undatedDraft } = draft;
  const saveDraft = { ...undatedDraft, branchId, branchName: saleBranch.branch?.name, ratedDelivery, freeDelivery: !!given, shipImmediately: undefined, ...(day ? { scheduledDispatchDate: day } : {}) };
  const prepared = prepareOrder(saveDraft);
  const deliveryReady = !initialDelivery || !!ratedDelivery;
  const reviewedPrice = initialDelivery && deliveryEnabled && productTotal.success
    ? method === "store" ? { amount: 0, currency: productTotal.data.shownTotal.currency } : selectedRate?.price
    : undefined;
  const reviewedExtraFee = initialDelivery && deliveryEnabled && method !== "store" ? selectedRate?.extraFee ?? null : null;
  const reviewedWithDelivery = productTotal.success && (!initialDelivery || reviewedPrice !== undefined)
    ? reviewedPrice !== undefined ? add(estimatedDeliveryCharge(given ? null : reviewedPrice, method === "store" ? null : selectedRate?.deliveryPayment, productTotal.data.shownTotal.currency))(productTotal.data.shownTotal) : ok(productTotal.data.shownTotal) : null;
  const reviewedTotal = reviewedWithDelivery?.success ? add(estimatedExtraFeeCharge(reviewedExtraFee, reviewedWithDelivery.data.currency))(reviewedWithDelivery.data) : reviewedWithDelivery;
  const retryQuotation = () => setQuoteAttempt(value => value + 1);
  const paidAmount = draftPaidAmount(draft);
  const format = (value: Money) => money(value.amount, value.currency, locale);
  const summary = summarizeDraft(draft);
  const author = state.status === "ready" ? { name: state.user.name } : undefined;
  const bestPromotion = (item: OrderDraftItem) => priceLine({ regularUnitPrice: regularPriceOf(item), promotions: item.promotions ?? [], manual: null }).promotion;
  const markOf = (item: OrderDraftItem) => lineMark({ regularUnitPrice: regularPriceOf(item), unitPrice: item.shownUnitPrice, promotion: bestPromotion(item),
    manual: item.discount ? { ...item.discount, ...(author ? { givenBy: author } : {}) } : null }, t, format);
  const discountedItem = discounting?.variantId ? draft.items.find(item => item.variantId === discounting.variantId) : undefined;
  const discountTarget: DiscountTarget | null = !discounting ? null : discountedItem ? {
    kind: "line", regularUnitPrice: regularPriceOf(discountedItem), quantity: discountedItem.quantity, promotion: bestPromotion(discountedItem),
    rest: unitPrice => summarizeDraft({ orderDiscount: draft.orderDiscount, items: draft.items.map(item => item.variantId === discountedItem.variantId ? { ...item, shownUnitPrice: unitPrice } : item) })?.products ?? null,
  } : discounting.variantId === null && summary ? { kind: "order", products: summary.items } : null;
  const discountCap = discounting ? sellerCapFor(discountLimit, { target: discounting.variantId, order: draft.orderDiscount?.value ?? null, saved: null,
    lines: draft.items.map(item => ({ key: item.variantId, regularUnitPrice: regularPriceOf(item), quantity: item.quantity, promotions: item.promotions ?? [], manual: item.discount?.value ?? null })) }) : null;
  const openDiscount = (variantId: string | null) => { refreshDiscountLimit(); setDiscounting({ variantId }); };
  const currentDiscount = discounting?.variantId === null ? draft.orderDiscount ?? null : discountedItem?.discount ?? null;
  /** A change that leaves the discounts covering everything is not applied unless they go. */
  const applyProducts = (next: OrderDraft) => {
    if (!draftDiscountsCover(next)) { setDraft(next); setDiscountRefused(false); setError(""); return; }
    askDiscountRefusal("DISCOUNTS_COVER_PRODUCTS", undefined, t, format, () => { setDraft(removeDraftDiscounts(next)); setDiscountRefused(false); setError(""); });
  };
  const setDiscount = (discount: Parameters<typeof withDraftDiscount>[2]) => {
    if (discounting) setDraft(current => withDraftDiscount(current, discounting.variantId, discount));
    setDiscounting(null); setDiscountRefused(false); setError("");
  };
  const currency = productTotal.success ? productTotal.data.shownTotal.currency : "";
  const orderTotal = reviewedTotal?.success ? reviewedTotal.data : productTotal.success ? productTotal.data.shownTotal : null;
  const language = orderLanguage(companyCountry, i18n.language);
  const deliveryState = draft.deliverImmediately ? "delivered" : "pending";
  const shippingSummary = useShippingSummary();
  const shippingChoice = !initialDelivery || !method ? null : method === "store" ? { method: "store" as const } : { method, districtCode: initialDelivery.districtCode };
  const card = { backgroundColor: theme.backgroundElement, borderColor: theme.border };
  const stockShort = exceedsShownStock(draft.items);
  const paymentNeedsStock = stockShort && !draft.deliverImmediately
    && paymentsDeductStock(draft.payments ?? [], initialDelivery ? (reviewedTotal?.success ? reviewedTotal.data : null) : orderTotal);
  const stockBlocked = stockShort && !!draft.deliverImmediately;
  const balance = paidAmount && reviewedTotal?.success ? subtract(paidAmount)(reviewedTotal.data) : null;
  // Delivering on save needs at least one payment, partial or full.
  const unpaidDelivery = !!draft.deliverImmediately && paidAmount?.amount === 0;
  // `draft.branchId` is the branch whose units the lines show; another branch has its own.
  const stockStale = draft.kind === "items" && !!branchId && draft.branchId !== branchId;
  const variantKey = draft.items.map(item => item.variantId).join(",");
  const stockRead = `${branchId}/${variantKey}/${stockAttempt}`;
  const stockFailed = stockStale && failedStockRead === stockRead;
  const saveBlocked = !saleBranch.ready || !prepared.success || (quoting && method !== "store") || offline || !!unavailableVariants.length || unpaidDelivery || stockBlocked
    // A sale with payment rows waits for the method list; without rows it never does.
    || ((draft.payments?.length ?? 0) > 0 && !paymentChoiceReady(choices.state));
  // Labels and shipping do not apply to store pickup; with home delivery or agency they wait for complete, rated shipping data.
  const dispatchApplies = method !== "store";
  const dispatchable = !!ratedDelivery && ratedDelivery.delivery.method !== "store";
  const hasPayment = prepared.success && !!prepared.data.request.payments?.length;
  const shortItems = draft.items.filter(item => item.quantity > item.shownStock)
    .map(item => t('shipItemShort', { name: item.productName, quantity: item.quantity, stock: item.shownStock }));
  const shipBlock = !dispatchable ? t('shipNeedsShipping') : draft.deliverImmediately ? t('shipExcludesDelivered')
    : stockShort ? t('shipNeedsStock', { items: shortItems.join(", ") }) : !hasPayment ? t('shipNeedsPayment') : null;

  useEffect(() => {
    if (error && stage === "review") scroll.current?.scrollToEnd({ animated: false });
  }, [error, stage]);
  useEffect(() => {
    activeCompany.current = companyId;
    let active = true;
    if (companyId) void deliverySettings.get().then(result => { if (active) setSettings(result.success ? result.data : null); });
    return () => { active = false; activeCompany.current = ""; };
  }, [companyId]);
  useEffect(() => {
    if (draft.kind === "empty") leaveAllowed.current = false;
    setDirty((draft.kind === "items" || reviewingOrder) && !leaveAllowed.current);
  }, [draft, reviewingOrder, setDirty]);
  useEffect(() => () => setDirty(false), [setDirty]);
  useEffect(() => {
    if (version.current === discardVersion) return;
    version.current = discardVersion;
    leaveAllowed.current = true;
    setDraft(emptyOrderDraft());
    setStage("products");
    setInitialDelivery(null); setNotedDay(null); setDeliveryAsked(false);
    setReviewingOrder(false); setUnavailableVariants([]); resetBranch();
    setQuoteAttempt(value => value + 1);
  }, [discardVersion, resetBranch]);
  usePreventRemove(dirty, ({ data }) => {
    if (leaveAllowed.current) { navigation.dispatch(data.action); return; }
    showConfirmation({ title: t('discardOrder'), description: t('discardOrderHint'),
      confirmLabel: t('discard'), cancelLabel: t('keepEditing'), destructive: true,
      onConfirm: () => { leaveAllowed.current = true; setDirty(false); navigation.dispatch(data.action); } });
  });

  useEffect(() => {
    if (!companyId || !pickerOpen) return;
    let active = true;
    const timer = setTimeout(() => { void orders.searchOrderCatalog(search.trim(), branchId).then((result) => {
      if (!active) return;
      setCatalogLoading(false);
      if (result.success) { setCatalog(result.data.filter((product) => product.variants.length)); setError(""); }
      else if (result.error.code === "BRANCH_NOT_ALLOWED") { setPickerOpen(false); refuseBranch(); }
      else setError(translations.t('searchProductsError'));
    }); }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [companyId, search, pickerOpen, branchId, refuseBranch]);
  useEffect(() => {
    if (!stockStale) return;
    let active = true;
    void orders.loadOrderCatalog(variantKey.split(","), branchId).then((result) => {
      if (!active) return;
      // A branch that was lost is not a failed read: its line says why, and asking again would be refused again.
      if (!result.success) { if (result.error.code === "BRANCH_NOT_ALLOWED") refuseBranch(); else setFailedStockRead(stockRead); return; }
      const units = new Map(result.data.flatMap(product => product.variants.map(variant => [variant.id, variant.stock] as const)));
      setDraft(current => ({ ...withShownStock(current, units), branchId }));
    });
    return () => { active = false; };
  }, [stockStale, branchId, variantKey, stockRead, refuseBranch]);

  const openCompleted = (outcome: Extract<ConfirmOrderOutcome, { kind: "completed" }>, thenPrint = false) => {
    leaveAllowed.current = true;
    setDirty(false);
    show({ id: outcome.order.id, shownTotal: outcome.shownTotal });
    router.replace(`/orders/${outcome.order.id}`);
    if (thenPrint) openPrint([{ id: outcome.order.id, number: outcome.order.number }], { origin: `/orders/${outcome.order.id}` });
  };
  // What was said about the previous branch goes when another one is chosen.
  const branchLine = { ...saleBranch, choose: (next: string) => { setError(""); saleBranch.choose(next); } };
  /** Why core refused the branch of a sale, naming the branch it was made in. */
  const branchRefusal = (name: string | undefined) => name ? translations.t('saleBranch.noLonger', { branch: name }) : translations.t('saleBranch.noLongerThere');
  const performSave = async (work: () => Promise<Result<ConfirmOrderOutcome, ConfirmOrderError>>, thenPrint = false, shipping = false) => {
    if (saving.current) return;
    saving.current = true;
    setSending(shipping ? "ship" : thenPrint ? "label" : "save");
    try {
      const connection = await Network.getNetworkStateAsync().catch(() => null);
      if (connection?.isConnected === false || connection?.isInternetReachable === false) { setError(t('offlineDraftSaved')); return; }
      const result = await work();
      if (activeCompany.current !== companyId) return;
      if (!result.success) {
        const failingVariantId = "issues" in result.error ? result.error.issues?.find(issue => issue.variantId)?.variantId ?? null : null;
        const missing = result.error.code === "VARIANT_NOT_FOUND" ? draft.items.find(item => item.variantId === failingVariantId) : undefined;
        const limit = result.error.code === "SELLER_DISCOUNT_LIMIT" && "discountLimit" in result.error ? result.error.discountLimit : undefined;
        if (result.error.code === "SELLER_DISCOUNT_LIMIT" || result.error.code === "DISCOUNTS_COVER_PRODUCTS" || result.error.code === "INVALID_DISCOUNT") {
          setDiscountRefused(true);
          refreshDiscountLimit();
          askDiscountRefusal(result.error.code, limit, translations.t.bind(translations), format, () => { setDraft(current => removeDraftDiscounts(current)); setDiscountRefused(false); setError(""); });
        }
        if (result.error.code === "BRANCH_REQUIRED") saleBranch.retry();
        // The line of the branch says why, beside the button that was pressed.
        if (result.error.code === "BRANCH_NOT_ALLOWED") { saleBranch.refuse(); setError(""); }
        else setError(limit ? discountRefusalLine(limit, translations.t.bind(translations), format) : missing
          ? translations.t('itemNoLongerAvailable', { name: Object.values(missing.variantAttributes).join(" / ") || missing.productName })
          : shipping && result.error.code === "PAYMENT_REQUIRED" ? translations.t('shipNeedsPayment')
          : translations.t(errorKey(result.error.code) ?? 'confirmOrderError'));
        if (["TOTAL_CHANGED", "RATE_UNAVAILABLE", "INVALID_DELIVERY_RATE", "INVALID_DISTRICT", "DELIVERY_METHOD_DISABLED"].includes(result.error.code)) {
          // The option is chosen again at what it costs now; everything typed stays.
          setInitialDelivery(current => current ? { ...current, choice: "", agencyId: "", dayChoice: model?.choice || current.dayChoice } : null);
          const latest = await deliverySettings.get();
          if (activeCompany.current !== companyId) return;
          if (latest.success) setSettings(latest.data);
          retryQuotation();
        }
        setProblemVariantId(failingVariantId);
        setProblemCode(result.error.code);
        void refreshPending();
        return;
      }
      if (result.data.kind === "completed") { openCompleted(result.data, thenPrint); return; }
      // Core may not have it yet: the sale waits on the phone under its own ID and the sync sends it, so it never duplicates.
      startNewSale(); setQueuedNotice(thenPrint ? "label" : "sale");
      void refreshPending(); syncPending();
    } finally { saving.current = false; setSending(false); }
  };
  const send = (toSend: OrderDraft, thenPrint = false) => performSave(reviewingOrder ? () => orders.reviewPendingOrder(companyId, toSend) : () => orders.completeOrder(toSend, companyId), thenPrint, !!toSend.shipImmediately);
  // Shipping is exclusive with delivering, so it never carries the delivered flag.
  const ship = () => { if (!shipBlock && !saveBlocked) void send({ ...saveDraft, shipImmediately: true, deliverImmediately: undefined }); };
  const complete = (thenPrint = false) => {
    if (!deliveryReady) { setDeliveryAsked(true); setShippingCollapsed(false); return; }
    if (!prepared.success || unavailableVariants.length) return;
    return send(saveDraft, thenPrint);
  };
  const startNewSale = () => {
    leaveAllowed.current = true;
    setDraft(emptyOrderDraft()); setStage("products"); setInitialDelivery(null); setNotedDay(null); setDeliveryAsked(false); saleBranch.reset();
    setReviewingOrder(false); setReviewingId(""); setDiscountRefused(false); setDiscounting(null); setUnavailableVariants([]); setUnavailableLabels({}); setError(""); setProblemVariantId(null); setProblemCode(null);
    scroll.current?.scrollTo({ y: 0, animated: true });
  };
  const restoreDelivery = (selection: RatedDeliveryAssignment["delivery"], savedDay: string | null) => {
    const recipient = selection.recipient;
    setInitialDelivery({ ...emptyDeliveryValues(recipient.name, selection.method === "store" ? recipient.phone : savedPhoneForForm(recipient.phone)),
      method: selection.method, choice: selection.method === "store" ? "store" : "", day: savedDay, pickedDay: savedDay,
      documentType: recipient.identity.kind === "document" ? recipient.identity.documentType : "absent",
      document: recipient.identity.kind === "document" ? recipient.identity.document : "",
      address: selection.method === "home" ? selection.destination.address : "",
      instructions: selection.method === "home" ? selection.destination.instructions ?? "" : "" });
    setQuoteAttempt(value => value + 1);
  };
  const reviewSavedOrder = async (sale: PendingOrderConfirmation) => {
    if (checking || sending) return;
    setChecking(true);
    const refused = sale.rejection?.code === "BRANCH_NOT_ALLOWED";
    let reviewBranch = saleBranch.review(sale.request.branchId, refused);
    let result = await orders.loadPendingOrderReview(companyId, sale.id, reviewBranch);
    if (activeCompany.current !== companyId) return;
    // Lost since the places were read: opened once more without it, as a sale core had already refused for its branch.
    if (!refused && reviewBranch && !result.success && result.error.code === "BRANCH_NOT_ALLOWED") {
      reviewBranch = saleBranch.review(reviewBranch, true);
      result = await orders.loadPendingOrderReview(companyId, sale.id, reviewBranch);
      if (activeCompany.current !== companyId) return;
    }
    setChecking(false);
    if (!result.success) { saleBranch.reset(); setError(translations.t(errorKey(result.error.code) ?? 'reviewSaleUnavailable')); return; }
    if (result.data.kind === "completed") { void refreshPending(); openCompleted(result.data); return; }
    if (result.data.kind !== "review") return;
    setDraft({ ...result.data.draft, branchId: reviewBranch }); setQueuedNotice(false); setDiscarded(false); setReviewingId(sale.id);
    setUnavailableVariants(result.data.unavailableVariantIds); setUnavailableLabels(result.data.unavailableLabels ?? {});
    setDiscountRefused(discountCodes.includes(result.data.pending.rejection?.code ?? ""));
    setReviewingOrder(true); setStage("review"); // A kept sale never changes branch without saying so.
    setError(saleBranch.kind !== "off" && sale.request.branchId && reviewBranch !== sale.request.branchId ? branchRefusal(sale.branchName) : "");
    const delivery = result.data.pending.request.delivery?.delivery;
    const savedDay = result.data.draft.scheduledDispatchDate ?? null;
    setNotedDay(savedDay); setDeliveryAsked(false);
    if (delivery) restoreDelivery(delivery, savedDay);
    else setInitialDelivery(null);
  };
  const addVariant = (product: Catalog[number], variant: Catalog[number]["variants"][number]) => {
    const result = addDraftItem(draft, newDraftItem({ variantId: variant.id, productName: product.name, variantAttributes: variant.attributes,
      sku: variant.sku, shownStock: variant.stock, quantity: 1, promotions: product.promotions }, catalogVariantPricing(product.currency, variant)),
      () => Crypto.randomUUID());
    if (result.success) { setDraft(draft.kind === "empty" ? { ...result.data, branchId } : result.data); setDiscountRefused(false); setSelected(null); setPickerOpen(false); setError(""); setQueuedNotice(false); setDiscarded(false); }
    else setError(variant.stock === 0 ? t('outOfStock') : t('variantAlreadyAdded'));
  };
  const changeQuantity = (variantId: string, quantity: number) => {
    const result = changeDraftQuantity(draft, variantId, quantity);
    if (result.success) applyProducts(result.data);
    else setError(t('quantityError'));
  };

  // The item list marks the unavailable item itself, so the review message is not repeated there.
  const backToProducts = () => { if (problemCode === "VARIANT_NOT_FOUND") setError(""); setCatalogLoading(true); setStage("products"); scroll.current?.scrollTo({ y: 0, animated: false }); };
  const showDeliveryFields = () => {
    if (!settings) return;
    setInitialDelivery(emptyDeliveryValues(draft.customer?.name ?? "", draft.customer?.phone ?? ""));
    setDeliveryAsked(false);
    setQuoteAttempt(value => value + 1);
  };

  // The recipient follows the customer until the seller edits it; an edited recipient is kept and the customer never changes.
  // Removing the customer keeps the recipient as it is (screen state only).
  const changeCustomer = (customer: OrderDraft["customer"]) => {
    const previous = draft.customer;
    setDraft(current => ({ ...current, customer }));
    if (!customer) return;
    setInitialDelivery(current => current && (!current.name && !current.phone || current.name === (previous?.name ?? "") && current.phone === (previous?.phone ?? ""))
      ? { ...current, name: customer.name, phone: customer.phone } : current);
  };
  const rejected = pending?.success ? pending.data.filter(sale => sale.rejection) : [];
  const reviewingHeld = reviewingOrder && rejected.some(sale => sale.id === reviewingId && isHeldSale(sale));
  const discardSale = (id: string) => showConfirmation({ title: t('discardSaleTitle'), description: t('discardSaleHint'),
    confirmLabel: t('discardSale'), cancelLabel: t('keepSale'), destructive: true,
    onConfirm: () => { void orders.discardHeldSale(companyId, id).then((result) => {
      if (activeCompany.current !== companyId) return;
      if (!result.success) { setError(translations.t('discardSaleError')); return; }
      if (reviewingOrder) startNewSale();
      setError(""); setDiscarded(true);
      void refreshPending();
    }); } });
  const discardUnreadable = () => { void orders.discardPendingOrderConfirmation(companyId).then((result) => {
    if (result.success) { void refreshPending(); syncPending(); setError(""); }
    else setError(translations.t('pendingStorageUnavailable'));
  }); };

  if (state.status !== "ready") return null;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <View testID="new-order-viewport" style={styles.page}>
    <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag" contentInsetAdjustmentBehavior="never">
      <View style={styles.heading}><Button variant="ghost" onPress={stage === "review" ? backToProducts : () => router.back()}>{t(stage === "review" ? 'editProducts' : 'backToOrders')}</Button>
        <ThemedText type="title" accessibilityRole="header">{t('newOrder')}</ThemedText></View>
      {queuedNotice ? <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite">{t(queuedNotice === "label" ? 'labelQueued' : 'saleQueued')}</ThemedText> : null}
      {discarded ? <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite">{t('saleDiscarded')}</ThemedText> : null}
      {pending && !pending.success ? <View style={[styles.card, card]}>
          <ThemedText type="smallBold" accessibilityRole="header">{t('pendingReadError')}</ThemedText>
          {pending.error.code === "INVALID_PENDING_DATA" ? <>
            <ThemedText type="small" themeColor="textSecondary">{t('discardInvalidAttemptHint')}</ThemedText>
            <Button variant="secondary" onPress={discardUnreadable}>{t('discardInvalidAttempt')}</Button>
          </> : <Button variant="secondary" onPress={() => void refreshPending()}>{t('retry')}</Button>}
        </View> : null}
      {!reviewingOrder ? rejected.map(sale => <View key={sale.id} testID="rejected-sale" style={[styles.card, card]}>
          <ThemedText type="smallBold" accessibilityRole="header">{t(isHeldSale(sale) ? 'unconfirmedSale' : 'rejectedSale')}</ThemedText>
          <ThemedText type="small">{isHeldSale(sale) ? t('unconfirmedSaleHint') : sale.rejection?.code === "VARIANT_NOT_FOUND" && sale.rejection.variantId && sale.itemLabels?.[sale.rejection.variantId]
            ? translations.t('itemNoLongerAvailable', { name: sale.itemLabels[sale.rejection.variantId] })
            : sale.rejection?.code === "SELLER_DISCOUNT_LIMIT" ? discountRefusalLine(sale.rejection.discountLimit, t, format)
            : sale.rejection?.code === "BRANCH_NOT_ALLOWED" ? branchRefusal(sale.branchName)
            : translations.t(errorKey(sale.rejection?.code ?? "") ?? 'confirmOrderError')}</ThemedText>
          <View style={styles.amountRow}><ThemedText>{t('itemCount', { count: sale.request.items.reduce((count, item) => count + item.quantity, 0) })}</ThemedText>
            <ThemedText style={styles.amount}>{money(sale.shownTotal.amount, sale.shownTotal.currency, locale)}</ThemedText></View>
          <Button variant="secondary" loading={checking} disabled={!!sending || draft.kind === "items" || saleBranch.kind === "loading" || saleBranch.kind === "unavailable"} onPress={() => void reviewSavedOrder(sale)}>{t('reviewRejectedSale')}</Button>
          {isHeldSale(sale) ? <Button variant="ghost" disabled={checking || !!sending} onPress={() => discardSale(sale.id)}>{t('discardSale')}</Button> : null}
        </View>) : null}
      {stage === "products" ? <SaleBranchLine sale={branchLine} disabled={!!sending} /> : null}
      {stockFailed ? <View style={styles.section}>
        <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t('saleBranch.stockError')}</ThemedText>
        <Button variant="secondary" onPress={() => setStockAttempt(value => value + 1)}>{t('retry')}</Button>
      </View> : null}
      <OrderCustomerCard customer={draft.customer} busy={!!sending} onChange={changeCustomer} />
      {stage === "products" ? <View style={[styles.card, card]}>
            <ThemedText type="subtitle" accessibilityRole="header">{t('items')}</ThemedText>
            {unavailableVariants.map((variantId, index) => <View key={variantId} style={styles.item}>
              <ThemedText accessibilityRole="alert">{unavailableLabels[variantId] ? t('itemNoLongerAvailable', { name: unavailableLabels[variantId] }) : t('savedProductUnavailable', { number: index + 1 })}</ThemedText>
              <Button variant="ghost" onPress={() => setUnavailableVariants(current => current.filter(id => id !== variantId))}>{t('removeUnavailableProduct', { number: index + 1 })}</Button>
            </View>)}
            {draft.items.map((item) => <View key={item.variantId} style={styles.item}>
              <ThemedText type="smallBold">{item.productName}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">{Object.entries(item.variantAttributes).map(([key, value]) => `${key}: ${value}`).join(" · ")} · {t('stockCount', { count: item.shownStock })}</ThemedText>
              <DiscountPrice type="default" before={item.regularUnitPrice ?? null} after={item.shownUnitPrice} format={format} suffix={` × ${item.quantity}`} />
              {markOf(item) ? <ThemedText type="small" themeColor={discountRefused && item.discount ? undefined : "textSecondary"}
                style={discountRefused && item.discount ? { color: theme.error } : undefined}>{markOf(item)}</ThemedText> : null}
              {item.quantity > item.shownStock ? <View style={[styles.note, { backgroundColor: theme.warningSurface }]}>
                <SymbolView name={{ ios: "exclamationmark.triangle", android: "warning" }} size={18} tintColor={theme.warning} />
                <ThemedText type="small" style={styles.noteText}>{t('creationStockWarning', { count: item.shownStock })}</ThemedText></View> : null}
              {problemVariantId === item.variantId ? <ThemedText accessibilityRole="alert">{problemCode === "VARIANT_NOT_FOUND" ? t('itemNoLongerAvailable', { name: Object.values(item.variantAttributes).join(" / ") || item.productName }) : t('reviewVariant')}</ThemedText> : null}
              <View style={styles.row}><Button variant="secondary" disabled={item.quantity <= 1} onPress={() => changeQuantity(item.variantId, item.quantity - 1)}>−</Button>
                <Button variant="secondary" onPress={() => changeQuantity(item.variantId, item.quantity + 1)}>+</Button>
                <Button variant="ghost" onPress={() => applyProducts(removeDraftItem(draft, item.variantId))}>{t('remove')}</Button>
                {canGiveDiscount || item.discount ? <Button variant="ghost" accessibilityLabel={t('orderDiscounts.lineLabel', { action: t(item.discount ? 'orderDiscounts.edit' : 'orderDiscounts.line'), name: item.productName })}
                  onPress={() => openDiscount(item.variantId)}>{t(item.discount ? 'orderDiscounts.edit' : 'orderDiscounts.line')}</Button> : null}</View>
            </View>)}
            <Button variant="secondary" disabled={!saleBranch.ready} onPress={() => { setSelected(null); setCatalogLoading(true); setPickerOpen(true); }}>{t('addProducts')}</Button>
          </View> : null}
      {stage === "products" ? null : <View style={styles.section}>
            <OrderItemsCard items={draft.items} total={productTotal.success ? money(productTotal.data.shownTotal.amount, productTotal.data.shownTotal.currency, locale) : null}
              format={(amount, currency) => money(amount, currency, locale)} onEdit={backToProducts} collapsible markOf={markOf} />
            {unavailableVariants.length ? <ThemedText accessibilityRole="alert">{t('savedProductsNeedReview')}</ThemedText> : null}
            <OrderPaymentCard choices={choices} payments={draft.payments ?? []} currency={currency} busy={!!sending} newId={() => Crypto.randomUUID()} format={amount => money(amount, currency, locale)}
              total={orderTotal ? orderTotal.amount : null} totalConfirmed={!!reviewedTotal?.success}
              onPaymentsChange={update => setDraft(current => ({ ...current, payments: update(current.payments ?? []) }))} />
            {paymentNeedsStock ? <ThemedText accessibilityRole="alert" style={{ color: theme.warning }}>{t('paymentNeedsStock')}</ThemedText> : null}
            <View style={[styles.card, card]}>
            <View style={styles.cardHeader}>
              <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t('delivery')}</ThemedText>
              <DeliveryBadge status={deliveryState} language={language} />
            </View>
            <DeliveryRow symbol={deliveryRowSymbols.status} label={t('rowDeliveryStatus')} value={deliveryStatusLabel(deliveryState, language)} disabled={!!sending} onPress={() => setStatusOpen(true)} />
            <View style={[styles.divider, { borderColor: theme.border }]} />
            {draft.deliverImmediately ? null : <>
              <OrderDayField row label={t('rowDispatch')} value={day ?? ""}
                display={day ? model?.arrival ? t('deliveryForm.daySummary', { day: shortDispatchDay(day, locale), arrival: shortDispatchDay(model.arrival, locale) }) : shortDispatchDay(day, locale) : undefined}
                onChange={next => { setNotedDay(next || null); setInitialDelivery(current => current ? { ...current, day: next || null, pickedDay: next || null } : null); }} />
              <View style={[styles.divider, { borderColor: theme.border }]} />
            </>}
            {settings && (initialDelivery || settings.home.enabled || settings.store.enabled || settings.agency.enabled) ? <>
              <DeliveryRow symbol={deliveryRowSymbols.shipping} label={t('rowShipping')} value={shippingSummary(shippingChoice)}
                muted={!initialDelivery} disabled={!!sending} expanded={initialDelivery ? !shippingCollapsed : undefined} onPress={() => {
                  if (!initialDelivery) { setShippingCollapsed(false); showDeliveryFields(); }
                  else setShippingCollapsed(value => !value);
                }} />
              {initialDelivery && model && context && !shippingCollapsed ? <>
                <DeliveryForm key={reviewingId} values={initialDelivery} onChange={next => {
                  // Each district chosen is quoted afresh; anything else reuses its quotation.
                  if (next.districtCode !== initialDelivery.districtCode) setQuoteAttempt(value => value + 1);
                  // A day picked on the form is not one noted by hand: it only removes a different noted one.
                  if (next.pickedDay !== initialDelivery.pickedDay && next.pickedDay !== notedDay) setNotedDay(null);
                  setInitialDelivery(next);
                }} model={model} context={context} errors={deliveryErrors} busy={!!sending} quoting={quoting} quoteError={quoteError} onRetry={retryQuotation}
                  language={language} locale={locale} customer={draft.customer ?? null} internationalPhone showDay={!draft.deliverImmediately} freeFor={freeFor} savedFree={false} />
                <Button variant="ghost" disabled={!!sending} onPress={() => { setInitialDelivery(null); setShippingCollapsed(false); setDeliveryAsked(false); }}>{t('removeShippingDetails')}</Button>
              </> : null}
            </> : <ThemedText themeColor="textSecondary">{t(!settings ? 'loadOrderDeliveryError' : canConfigure ? 'orderDeliveryDisabled' : 'orderDeliveryDisabledAskAdmin')}</ThemedText>}
            {dispatchApplies ? <>
              <View style={[styles.divider, { borderColor: theme.border }]} />
              <DeliveryRow symbol={deliveryRowSymbols.label} label={t('rowLabel')} value={sending === "label" ? t('dispatchPreparing') : t('rowLabelPrint')}
                muted={!dispatchable} disabled={!!sending || !dispatchable || saveBlocked} onPress={() => complete(true)} />
            </> : null}
            {unpaidDelivery
              ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t('deliveryNeedsPayment')}</ThemedText> : null}
            {draft.deliverImmediately && stockShort
              ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t('deliveryNeedsStock')}</ThemedText> : null}
            {dispatchApplies ? <>
              <Button variant="secondary" loading={sending === "ship"} disabled={!!shipBlock || saveBlocked || !!sending} onPress={ship}>{t('shipOrder')}</Button>
              {shipBlock ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{shipBlock}</ThemedText> : null}
            </> : null}
            </View>
            <OptionSheet visible={statusOpen} title={t('rowDeliveryStatus')} value={deliveryState} onClose={() => setStatusOpen(false)}
              options={(["pending", "delivered"] as const).map(value => ({ value, label: deliveryStatusLabel(value, language) }))}
              onSelect={value => setDraft(current => ({ ...current, deliverImmediately: value === "delivered" }))} />
            <View style={[styles.card, card]}>
            <ThemedText type="subtitle" accessibilityRole="header">{t('creationSummary')}</ThemedText>
            {productTotal.success && summary ? <View style={styles.amountRow}><ThemedText>{t(draft.orderDiscount ? 'orderDiscounts.subtotal' : 'estimatedProductsLabel')}</ThemedText><ThemedText style={styles.amount}>{format(summary.items)}</ThemedText></View> : null}
            {draft.orderDiscount && summary ? <View style={styles.amountRow}><View style={styles.flex}><ThemedText>{t('orderDiscounts.row')}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary" style={discountRefused ? { color: theme.error } : undefined}>{manualDetail({ ...draft.orderDiscount, ...(author ? { givenBy: author } : {}) }, t, format, false)}</ThemedText></View>
              <ThemedText style={styles.amount}>−{format(summary.discount)}</ThemedText></View> : null}
            {summary && (canGiveDiscount || draft.orderDiscount) ? <Button variant="ghost" disabled={!!sending} onPress={() => openDiscount(null)}>{t(draft.orderDiscount ? 'orderDiscounts.edit' : 'orderDiscounts.add')}</Button> : null}
            {reviewedPrice !== undefined && reviewedTotal?.success ? <><View style={styles.amountRow}><ThemedText>{reviewedPrice !== null && selectedRate?.deliveryPayment === "at_destination" && method !== "store" ? t('extraFeeAtDestinationRow', { name: t('delivery') }) : t('delivery')}</ThemedText>{given && reviewedPrice ? <View><DiscountPrice type="default" before={reviewedPrice} after={{ amount: 0, currency: reviewedPrice.currency }} afterText={t('orderDiscounts.free')} format={format} /></View>
              : <ThemedText style={styles.amount}>{reviewedPrice === null ? t('deliveryUnpriced') : money(reviewedPrice.amount, reviewedPrice.currency, locale)}</ThemedText>}</View>
              {given ? <ThemedText type="small" themeColor="textSecondary">{t('orderDiscounts.freeFrom', { amount: format(given.minimum) })}</ThemedText> : null}
              {reviewedExtraFee ? <View style={styles.amountRow}><ThemedText>{reviewedExtraFee.payment === "at_destination" ? t('extraFeeAtDestinationRow', { name: reviewedExtraFee.name }) : reviewedExtraFee.name}</ThemedText><ThemedText style={styles.amount}>{money(reviewedExtraFee.amount.amount, reviewedExtraFee.amount.currency, locale)}</ThemedText></View> : null}
              <View style={styles.amountRow}><ThemedText>{t('totalLabel')}</ThemedText><ThemedText style={styles.amount}>{money(reviewedTotal.data.amount, reviewedTotal.data.currency, locale)}</ThemedText></View></> : null}
            {paidAmount ? <View style={styles.amountRow}><ThemedText>{t('initialPaid')}</ThemedText><ThemedText style={styles.amount}>{money(paidAmount.amount, paidAmount.currency, locale)}</ThemedText></View> : null}
            {balance?.success ? <View style={styles.amountRow}><ThemedText>{t('estimatedBalance')}</ThemedText><ThemedText style={styles.amount}>{money(Math.max(0, balance.data.amount), balance.data.currency, locale)}</ThemedText></View> : null}
            <ThemedText themeColor="textSecondary">{t('creationPriceHint')}</ThemedText>
            {reviewingHeld ? <ThemedText accessibilityRole="alert" style={{ color: theme.warning }}>{t('unconfirmedSaleHint')}</ThemedText> : null}
            <SaleBranchLine sale={branchLine} disabled={!!sending} />
            <Button disabled={saveBlocked || !!sending} loading={sending === "save"} onPress={() => void complete()}>{t(reviewingOrder ? 'saveReviewedOrder' : 'saveOrder')}</Button>
            {offline ? <ThemedText type="small" accessibilityRole="alert">{t('offlineEditing')}</ThemedText> : null}
            {reviewingHeld ? <Button variant="ghost" disabled={!!sending} onPress={() => discardSale(reviewingId)}>{t('discardSale')}</Button> : null}
            </View>
          </View>}
      {draftDiscountsCover(draft) ? <ThemedText accessibilityRole="alert" style={[styles.error, { color: theme.error }]}>{`${t('orderDiscounts.coverTitle')}. ${t('orderDiscounts.coverText')}`}</ThemedText> : null}
      {error && !pickerOpen ? <ThemedText accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.error, { color: theme.error }]}>{error}</ThemedText> : null}
    </ScrollView>
    {stage === "products" ? <View style={[styles.footer, { backgroundColor: theme.background, borderColor: theme.border }]}>
      <View style={styles.footerTotal}>
        <ThemedText type="small" themeColor="textSecondary">{t('estimatedProductsLabel')}</ThemedText>
        <ThemedText style={styles.amount}>{productTotal.success ? money(productTotal.data.shownTotal.amount, productTotal.data.shownTotal.currency, locale) : "—"}</ThemedText>
      </View>
      <View style={styles.footerAction}>
        <Button disabled={draft.kind === "empty" || !!unavailableVariants.length} onPress={() => { setStage("review"); setError(""); scroll.current?.scrollTo({ y: 0, animated: false }); }}>{t('continueOrder')}</Button>
      </View>
    </View> : null}
    <ProductPickerSheet visible={pickerOpen} search={search} loading={catalogLoading} catalog={catalog} selected={selected}
      addedVariantIds={draft.items.map(item => item.variantId)} error={error} format={(amount, currency) => money(amount, currency, locale)}
      onSearchChange={value => { setCatalogLoading(true); setSearch(value); }} onSelect={setSelected} onAdd={addVariant}
      onClose={() => { setPickerOpen(false); setSelected(null); setError(""); }} />
    {discountTarget ? <DiscountSheet subject={discountedItem?.productName} target={discountTarget} current={currentDiscount} cap={discountCap} newSale format={format}
      onApply={setDiscount} onRemove={() => setDiscount(null)} onClose={() => setDiscounting(null)} /> : null}
    </View></KeyboardAvoidingView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { gap: 16, padding: 16, paddingBottom: 24, maxWidth: 640, width: "100%", alignSelf: "center" },
  heading: { gap: 4 }, cardHeader: { flexDirection: "row", alignItems: "center", gap: 8 }, flex: { flex: 1 }, divider: { borderTopWidth: 1 },
  card: { borderWidth: 1, borderRadius: 8, padding: 16, gap: 12 },
  amountRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  amount: { fontVariant: ["tabular-nums"], textAlign: "right", flexShrink: 1 }, section: { gap: 12 }, item: { gap: 8, paddingVertical: 12 }, row: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, error: { padding: 12 },
  footer: { flexDirection: "row", alignItems: "center", gap: 16, padding: 16, borderTopWidth: 1 },
  footerTotal: { flex: 1 }, footerAction: { flex: 1 },
  note: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 8 }, noteText: { flex: 1 } });
