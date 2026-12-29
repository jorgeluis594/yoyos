import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, findNodeHandle, Platform, ScrollView, StyleSheet, View } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { SafeAreaView } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import * as Crypto from "expo-crypto";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { ConfirmOrderReviewResponse, OrderReviewResponse } from "@shared/contracts/order-review";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { askDiscountRefusal, askFreeDeliveryLoss } from "@mobile/features/orders/presentation/discount-dialogs";
import { lineMark } from "@mobile/features/orders/presentation/discount-model";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { lineTermsOf, noEditDiscounts, type EditDiscounts } from "@mobile/features/orders/domain/order-discounts";
import { isLostAnswer } from "@mobile/features/orders/application/in-doubt";
import { DoubtBadge } from "@mobile/features/orders/presentation/doubt-badge";
import { estimatedAmount, estimatedOrderTotal, estimatedUnitPrice, type VariantPricingById } from "@mobile/features/orders/domain/order-estimates";
import { confirmReview, loadVariantPricing, type UndoOutcome } from "@mobile/features/orders/presentation/order-review-actions";
import { doubtsByItem, lineLabel, reasonText, undoConfirmationLines, undoRefusalText } from "@mobile/features/orders/presentation/order-review-model";
import { typedQuantity } from "@mobile/features/orders/presentation/order-items-editor";
import { ReviewPoints } from "@mobile/features/orders/presentation/review-points";
import { correctionsToSend, hasCorrections, isRemoved, keepCorrections, quantityTextOf, remainingCount, type CorrectionDraft } from "@mobile/features/orders/presentation/review-corrections";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { useTheme } from "@mobile/hooks/use-theme";

type Order = OrderAggregateResponse;
type Review = OrderReviewResponse;
type Money = Order["total"];
export type FreshOrderReview = Readonly<{ order: Order; review: Review }>;

type Props = Readonly<{
  origin: "link" | "detail";
  order: Order;
  review: Review;
  format: (value: Money) => string;
  onClose: () => void;
  /** `shownTotal`: the total the seller saw when confirming, to name the stored one when it differs. */
  onConfirmed: (result: ConfirmOrderReviewResponse, shownTotal: Money) => void;
  /** Reloads the order and its review, or answers null when that failed. */
  onReload: () => Promise<FreshOrderReview | null>;
  onUndo: (messageId: string, onInDoubt: () => void) => Promise<UndoOutcome>;
}>;

type Notice = Readonly<{ text: string; tone: "alert" | "polite" }>;

/** Moves the screen reader's focus to a view, where the platform can. */
function focusOn(view: View | null) {
  const handle = view && Platform.OS !== "web" ? findNodeHandle(view) : null;
  if (handle !== null) try { AccessibilityInfo.setAccessibilityFocus(handle); } catch { /* Nothing to focus on this platform. */ }
}


/** The review of an order: marked changes first, the points to resolve, the other products and the total. Confirming saves the corrections of marked items and records the review. */
export function OrderReviewModal({ origin, order, review, format, onClose, onConfirmed, onReload, onUndo }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [draft, setDraft] = useState<CorrectionDraft>({});
  const [busy, setBusy] = useState<"saving" | "undoing" | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  const title = useRef<View>(null);
  const alertBox = useRef<View>(null);
  // The client id of the confirmation: kept while its answer is unknown, new when the corrections change.
  const reviewId = useRef<string | null>(null);
  // «Quitar descuentos»: every discount given by hand goes with the confirmation.
  const [removeDiscounts, setRemoveDiscounts] = useState(false);
  const discountEdit: EditDiscounts = removeDiscounts ? { lines: Object.fromEntries(order.items.map((item) => [item.id, null])), order: null } : noEditDiscounts;
  useEffect(() => { focusOn(title.current); }, []);
  useEffect(() => { if (notice?.tone === "alert") focusOn(alertBox.current); }, [notice]);

  const [pricing, setPricing] = useState<VariantPricingById | null>(null);
  useEffect(() => {
    let current = true;
    void loadVariantPricing(order.items.map((item) => item.variantId)).then((prices) => { if (current) setPricing(prices); });
    return () => { current = false; };
  }, [order.id]); // eslint-disable-line react-hooks/exhaustive-deps -- read once when the review opens, like the edit
  const readOnly = order.cancelled || order.deliveryStatus !== "pending";
  const lockText = readOnly ? t(order.cancelled ? "itemsEdit.saveCancelled" : order.deliveryStatus === "shipped" ? "itemsEdit.lockedShipped" : "itemsEdit.lockedDelivered") : null;
  const marks = doubtsByItem(review);
  const controlled = (item: Order["items"][number]) => !readOnly && marks.has(item.id);
  const corrected = removeDiscounts || hasCorrections(draft, order.items);
  const corrections = correctionsToSend(draft, order.items);
  const remaining = remainingCount(draft, order.items);
  const money = (amount: number) => format({ amount, currency: order.total.currency });
  const reasonContext = { t, money };
  const quantityOf = (item: Order["items"][number]) => typedQuantity(quantityTextOf(draft, item)) ?? item.quantity;
  // The estimate: corrected lines of variants with volume prices show the resolved price; core decides on confirming.
  const shownTotal = estimatedOrderTotal(order, order.items.filter((item) => !isRemoved(draft, item)).map((item) => ({ item, quantity: quantityOf(item) })), pricing, discountEdit).amount;
  const edit = (itemId: string, change: { quantity?: string; removed?: boolean }, item: Order["items"][number]) => {
    reviewId.current = null;
    setDraft((current) => ({ ...current, [itemId]: { quantity: change.quantity ?? quantityTextOf(current, item), removed: change.removed ?? isRemoved(current, item) } }));
  };
  const allMarksCorrected = review.doubtful.length > 0 && review.doubtful.every(({ change }) => change.after && order.items.some((item) => item.id === change.after?.itemId && (isRemoved(draft, item) || quantityTextOf(draft, item) !== String(item.quantity))));

  async function reloadKeeping(affected: ReadonlySet<string>, message: string) {
    const fresh = await onReload();
    reviewId.current = null;
    if (!fresh) { setNotice({ text: t("orderReview.loadError"), tone: "alert" }); return; }
    setTouched(affected);
    setDraft((current) => keepCorrections(current, order, fresh.order, fresh.review, affected));
    setNotice({ text: message, tone: "alert" });
  }

  async function confirm(freeDeliveryLoss: "refuse" | "accept" = "refuse") {
    if (busy || corrections === null) return;
    setBusy("saving"); setNotice(null);
    reviewId.current ??= Crypto.randomUUID();
    const result = await confirmReview(order.id, { id: reviewId.current, origin, linkAction: null, loaded: review.loaded, corrections, freeDeliveryLoss, ...(removeDiscounts ? { removeDiscounts: true as const } : {}) }, () => setNotice({ text: t("orderReview.inDoubt"), tone: "polite" }));
    if (result.success) { setBusy(null); onConfirmed(result.data, { amount: shownTotal, currency: order.total.currency }); return; }
    const { code } = result.error;
    if (code === "REVIEW_OUTDATED") await reloadKeeping(new Set(result.error.affectedItemIds ?? []), t("orderReview.messageArrived"));
    else if (code === "ORDER_CHANGED") await reloadKeeping(new Set(), t("orderReview.anotherSeller"));
    else if (code === "DELIVERY_LOCKED" || code === "ORDER_CANCELLED") {
      const fresh = await onReload();
      reviewId.current = null; setDraft({}); setRemoveDiscounts(false);
      setNotice({ text: t(!fresh || fresh.order.cancelled ? "itemsEdit.saveCancelled" : fresh.order.deliveryStatus === "shipped" ? "itemsEdit.saveShipped" : "itemsEdit.saveDelivered"), tone: "alert" });
    }
    else if (code === "FREE_DELIVERY_LOST" && result.error.freeDeliveryLoss)
      askFreeDeliveryLoss(result.error.freeDeliveryLoss, !!order.taxSubmissionLock, t, format, () => void confirm("accept"), () => {});
    else if (code === "DISCOUNTS_COVER_PRODUCTS" || code === "SELLER_DISCOUNT_LIMIT")
      askDiscountRefusal(code, result.error.discountLimit, t, format, () => { reviewId.current = null; setRemoveDiscounts(true); setNotice({ text: t("orderDiscounts.removedOnConfirm"), tone: "polite" }); });
    else if (code === "LAST_ITEM") setNotice({ text: t("itemsEdit.lastItem"), tone: "alert" });
    else if (code === "VARIANT_NOT_FOUND") setNotice({ text: t("itemsEdit.deactivated"), tone: "alert" });
    else if (isLostAnswer(code) || code === "SERVICE_UNAVAILABLE" || code === "RATE_LIMITED") setNotice({ text: t("orderReview.notSent"), tone: "alert" });
    else setNotice({ text: t("orderReview.refused"), tone: "alert" });
    setBusy(null);
  }

  function askUndo(row: Review["messageRows"][number]) {
    if (busy || corrected) return;
    const messageId = row.messageId;
    showConfirmation({ title: t("orderReview.undoTitle"), description: undoConfirmationLines(row.changes, t, row.pendings).join("\n"), confirmLabel: t("orderReview.undoConfirm"), cancelLabel: t("orderReview.undoKeep"), destructive: true, onConfirm: () => void undo(messageId) });
  }
  async function undo(messageId: string) {
    setBusy("undoing"); setNotice(null);
    const outcome = await onUndo(messageId, () => setNotice({ text: t("orderReview.undoInDoubt"), tone: "polite" }));
    if (outcome.kind === "done") { setNotice({ text: t("orderReview.undoDone"), tone: "polite" }); AccessibilityInfo.announceForAccessibility(t("orderReview.undoDone")); }
    else if (outcome.kind === "refused") setNotice({ text: undoRefusalText(outcome.reason, review.messageRows.find((row) => row.messageId === messageId)?.changes ?? [], t), tone: "alert" });
    else setNotice({ text: t("orderReview.undoFailed"), tone: "alert" });
    setBusy(null);
  }

  const requestClose = () => {
    if (busy === "saving") return;
    if (corrected) showConfirmation({ title: t("orderReview.leaveTitle"), confirmLabel: t("orderReview.leaveDiscard"), cancelLabel: t("orderReview.leaveKeep"), destructive: true, onConfirm: onClose });
    else onClose();
  };

  /** «Ir al chat» closes the review without sending the link; corrections ask first. */
  const leaveTo = (open: () => void) => {
    const go = () => { onClose(); open(); };
    if (corrected) showConfirmation({ title: t("orderReview.leaveTitle"), confirmLabel: t("orderReview.leaveDiscard"), cancelLabel: t("orderReview.leaveKeep"), destructive: true, onConfirm: go });
    else go();
  };

  const undoBlock = corrected ? t("orderReview.undoBlockedByCorrections") : null;
  /** Undo reverts the whole message, so it is offered only with the message's row loaded: its changes, its reason or its pendings are not known otherwise. */
  const undoControl = (messageId: string) => {
    const row = review.messageRows.find((candidate) => candidate.messageId === messageId);
    if (readOnly || order.status === "cancelled" || !row) return null;
    if (row.undo.kind === "refused") return <ThemedText type="small" themeColor="textSecondary">{undoRefusalText(row.undo.reason, row.changes, t)}</ThemedText>;
    if (row.undo.kind === "undone") return <ThemedText type="small" themeColor="textSecondary">{t("orderReview.undone")}</ThemedText>;
    return <>
      <Button variant="secondary" disabled={busy !== null || corrected} accessibilityHint={undoBlock ?? undefined} onPress={() => askUndo(row)}>{t("orderReview.undoMessage")}</Button>
      {undoBlock ? <ThemedText type="small" themeColor="textSecondary">{undoBlock}</ThemedText> : null}
    </>;
  };

  const otherItems = order.items.filter((item) => !marks.has(item.id));
  const changedIds = new Set(review.products.filter((product) => product.changedSinceLastReview).map((product) => product.itemId));
  const seenItems = new Set<string>();
  const cardStyle = { backgroundColor: theme.backgroundElement, borderColor: theme.border };

  return <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={requestClose}>
    <ThemedView style={styles.page} testID="order-review-modal"><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
      <View style={styles.header}>
        <View ref={title} accessible style={styles.flex}>
          <ThemedText type="subtitle" accessibilityRole="header">{t("orderReview.title", { number: order.number })}</ThemedText>
          {origin === "link" ? <ThemedText type="small" themeColor="textSecondary">{t("orderReview.subtitle")}</ThemedText> : null}
        </View>
        <Button variant="ghost" disabled={busy === "saving"} onPress={requestClose}>{t("orderReview.close")}</Button>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {lockText ? <ThemedText type="small" themeColor="textSecondary">{lockText}</ThemedText> : null}
        {notice ? <View ref={alertBox} accessible={notice.tone === "alert"}><ThemedText accessibilityRole={notice.tone === "alert" ? "alert" : undefined} accessibilityLiveRegion="polite" style={notice.tone === "alert" ? { color: theme.error } : undefined}>{notice.text}</ThemedText></View> : null}
        {review.doubtful.length > 0 ? <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">{t("orderReview.sectionDoubts")}</ThemedText>
          {allMarksCorrected ? <ThemedText type="small" themeColor="textSecondary">{t("orderReview.allReviewed")}</ThemedText> : null}
          {review.doubtful.map(({ change, quote }) => {
            const item = change.after ? order.items.find((candidate) => candidate.id === change.after?.itemId) : undefined;
            const reason = change.decision.kind === "doubtful" ? reasonText(change.decision.reason, reasonContext) : "";
            const firstOfItem = item ? !seenItems.has(item.id) : true;
            if (item) seenItems.add(item.id);
            if (!item || !change.after) {
              const gone = change.before ?? change.after;
              return <View key={change.id} style={[styles.card, cardStyle]}>
                <ThemedText style={styles.strong}>{t("orderReview.removedByMessage", { line: gone ? lineLabel(gone, t) : "" })}</ThemedText>
                <ThemedText type="small" themeColor="textSecondary">{reason}</ThemedText>
                {quote ? <ThemedText type="small" themeColor="textSecondary">{t("orderReview.quote", { quote })}</ThemedText> : null}
                {undoControl(change.messageId)}
              </View>;
            }
            const text = quantityTextOf(draft, item);
            const quantity = typedQuantity(text);
            const removed = isRemoved(draft, item);
            return <View key={change.id} style={[styles.card, cardStyle]}>
              <View accessible accessibilityLabel={t("orderReview.doubtOf", { item: lineLabel(change.after, t, item.quantity), reason }) + (quote ? `. ${t("orderReview.quote", { quote })}` : "")} style={styles.section}>
                <DoubtBadge />
                <ThemedText style={styles.strong}>{lineLabel(change.after, t, item.quantity)} · {format(estimatedAmount(item, quantityOf(item), pricing, lineTermsOf(order, item, discountEdit)))}</ThemedText>
                {quantityOf(item) !== item.quantity && !removed ? <ThemedText type="small" themeColor="textSecondary">{quantityOf(item)} × {format(estimatedUnitPrice(item, quantityOf(item), pricing, lineTermsOf(order, item, discountEdit)))}</ThemedText> : null}
                <ThemedText type="small" themeColor="textSecondary">{reason}</ThemedText>
                {quote ? <ThemedText type="small" themeColor="textSecondary">{t("orderReview.quote", { quote })}</ThemedText> : null}
                {touched.has(item.id) ? <ThemedText type="small" style={{ color: theme.warning }}>{t("orderReview.changedWhileReviewing")}</ThemedText> : null}
              </View>
              {controlled(item) && firstOfItem ? <>
                {removed ? <ThemedText type="small" themeColor="textSecondary">{t("orderReview.willRemove")}</ThemedText> : <>
                  <QuantityStepper value={text} min={1} max={maxOrderLineQuantity} disabled={busy !== null}
                    onChange={(next) => edit(item.id, { quantity: next }, item)} accessibilityLabel={t("itemsEdit.quantity", { name: item.productName })}
                    decreaseLabel={t("itemsEdit.decrease", { name: item.productName })} increaseLabel={t("itemsEdit.increase", { name: item.productName })} />
                  {quantity === null ? <ThemedText type="small" style={{ color: theme.error }} accessibilityRole="alert">{t("itemsEdit.quantityInvalid")}</ThemedText> : null}
                  <Button variant="ghost" accessibilityLabel={t("itemsEdit.removeLabel", { name: item.productName })} accessibilityHint={remaining === 1 ? t("itemsEdit.lastItem") : undefined}
                    disabled={busy !== null || remaining === 1} onPress={() => edit(item.id, { removed: true }, item)}>{t("itemsEdit.remove")}</Button>
                  {remaining === 1 ? <ThemedText type="small" themeColor="textSecondary">{t("itemsEdit.lastItem")}</ThemedText> : null}
                </>}
              </> : null}
              {undoControl(change.messageId)}
            </View>;
          })}
        </View> : null}
        <ReviewPoints points={review.points} money={money} place={{ kind: "review", disabled: busy !== null, leave: leaveTo }} />
        {otherItems.length > 0 || review.removedSinceLastReview.length > 0 ? <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">{t("orderReview.sectionProducts")}</ThemedText>
          {otherItems.map((item) => <View key={item.id} accessible style={[styles.card, cardStyle]}>
            <View style={styles.productRow}>
              <View style={styles.flex}>
                <ThemedText style={styles.strong}>{item.productName}</ThemedText>
                {Object.values(item.variantAttributes).length ? <ThemedText type="small" themeColor="textSecondary">{Object.values(item.variantAttributes).join(" · ")}</ThemedText> : null}
                <LineDiscount order={order} item={item} edit={discountEdit} pricing={pricing} format={format} />
              </View>
              <ThemedText style={styles.strong}>{format(removeDiscounts ? estimatedAmount(item, item.quantity, pricing, lineTermsOf(order, item, discountEdit)) : item.subtotal)}</ThemedText>
            </View>
            {changedIds.has(item.id) ? <View style={styles.inline}><SymbolView name={{ ios: "clock.arrow.circlepath", android: "history" }} size={16} tintColor={theme.textSecondary} />
              <ThemedText type="small" themeColor="textSecondary">{t("orderReview.changedSince")}</ThemedText></View> : null}
          </View>)}
          {review.removedSinceLastReview.map((line) => <ThemedText key={line.itemId} type="small" themeColor="textSecondary">{t("orderReview.removedSince", { line: lineLabel(line, t) })}</ThemedText>)}
        </View> : null}
      </ScrollView>
      <View style={[styles.bar, cardStyle]}>
        <View style={styles.totalRow}>
          <ThemedText style={styles.strong}>{t("orderReview.total")}</ThemedText>
          <ThemedText style={styles.strong}>{money(shownTotal)}</ThemedText>
        </View>
        {corrected ? <ThemedText type="small" themeColor="textSecondary">{t("orderReview.estimateNote")}</ThemedText> : null}
        {corrected ? <Button variant="secondary" disabled={busy !== null} onPress={() => { reviewId.current = null; setDraft({}); setRemoveDiscounts(false); setNotice(null); setTouched(new Set()); }}>{t("orderReview.discardCorrections")}</Button> : null}
        <Button loading={busy === "saving"} disabled={busy !== null || corrections === null} onPress={() => void confirm()}>{t("orderReview.confirm")}</Button>
      </View>
    </SafeAreaView></ThemedView>
  </Modal>;
}

/** «2 × S/ 40.00» of an unmarked product, with its price before and the discount that reaches it. */
function LineDiscount({ order, item, edit, pricing, format }: Readonly<{ order: Order; item: Order["items"][number]; edit: EditDiscounts; pricing: VariantPricingById | null; format: (value: Money) => string }>) {
  const { t } = useTranslation();
  const terms = lineTermsOf(order, item, edit);
  const unitPrice = terms ? estimatedUnitPrice(item, item.quantity, pricing, terms) : item.unitPrice;
  const stored = order.discounts?.lines.find((line) => line.itemId === item.id)?.manual;
  const mark = terms ? lineMark({ ...terms, unitPrice, manual: terms.manual && stored ? stored : terms.manual }, t, format) : null;
  if (!terms || !mark) return <ThemedText type="small" themeColor="textSecondary">{item.quantity} × {format(unitPrice)}</ThemedText>;
  return <>
    <DiscountPrice before={terms.regularUnitPrice} after={unitPrice} format={format} prefix={`${item.quantity} × `} />
    <ThemedText type="small" themeColor="textSecondary">{mark}</ThemedText>
  </>;
}

const styles = StyleSheet.create({
  page: { flex: 1 }, flex: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, padding: 16 },
  content: { gap: 16, padding: 16, paddingTop: 4, paddingBottom: 32, maxWidth: 640, width: "100%", alignSelf: "center" },
  section: { gap: 10 },
  card: { gap: 8, padding: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  strong: { fontWeight: "600" },
  productRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6 },
  bar: { gap: 8, padding: 16, borderTopWidth: StyleSheet.hairlineWidth, paddingBottom: Platform.OS === "ios" ? 24 : 16 },
  totalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
});
