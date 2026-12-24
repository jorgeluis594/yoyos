import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { useCan } from "@mobile/features/users/ui-composition";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import type { DiscountLimitResponse } from "@shared/contracts/order-discounts";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { estimatedAmount, estimatedOrderTotal, estimatedUnitPrice, estimateOrder, type VariantPricingById } from "@mobile/features/orders/domain/order-estimates";
import { discountOnProducts, lineTermsOf, noEditDiscounts, sameDiscountValue, type EditDiscounts, type ManualDiscountInput } from "@mobile/features/orders/domain/order-discounts";
import { DiscountSheet } from "@mobile/features/orders/presentation/discount-sheet";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { lineMark, sellerCapFor, type DiscountTarget } from "@mobile/features/orders/presentation/discount-model";
import tokens from "../../../../../../docs/design-tokens.json";

type OrderItem = OrderAggregateResponse["items"][number];

/** The seller's edit of the items: the lines as loaded, the base revision they were loaded with, the typed quantities, the removed lines and the discounts changed. */
export type ItemsDraft = Readonly<{ base: string; items: readonly OrderItem[]; quantities: Readonly<Record<string, string>>; removed: ReadonlySet<string>;
  stored: OrderAggregateResponse["discounts"]; discounts: EditDiscounts }>;
export type ItemsLine = Readonly<{ variantId: string; quantity: number; discount?: ManualDiscountInput | null }>;

/** Pins the loaded lines and revision. */
export function startItemsDraft(order: OrderAggregateResponse): ItemsDraft {
  return { base: order.revisions.items, items: order.items, quantities: Object.fromEntries(order.items.map((item) => [item.id, String(item.quantity)])), removed: new Set(),
    stored: order.discounts, discounts: noEditDiscounts };
}

const storedManualOf = (draft: ItemsDraft, itemId: string): ManualDiscountInput | null => draft.stored?.lines.find((line) => line.itemId === itemId)?.manual ?? null;
const sameDiscount = (a: ManualDiscountInput | null, b: ManualDiscountInput | null) =>
  a === null || b === null ? a === b : sameDiscountValue(a.value, b.value) && a.reason === b.reason;

/** Sets or removes the discount of a line (`itemId`) or of the order (`null`); one equal to the stored discount is no change. */
export function withItemsDiscount(draft: ItemsDraft, itemId: string | null, discount: ManualDiscountInput | null): ItemsDraft {
  if (itemId === null) {
    const { order: _order, ...rest } = draft.discounts;
    return { ...draft, discounts: sameDiscount(discount, draft.stored?.order ?? null) ? rest : { ...rest, order: discount } };
  }
  const { [itemId]: _line, ...lines } = draft.discounts.lines;
  return { ...draft, discounts: { ...draft.discounts, lines: sameDiscount(discount, storedManualOf(draft, itemId)) ? lines : { ...lines, [itemId]: discount } } };
}

/** Takes every discount given by hand out of the edit; promotions stay and nothing is saved. */
export const withoutItemsDiscounts = (draft: ItemsDraft): ItemsDraft =>
  draft.items.reduce((next, item) => withItemsDiscount(next, item.id, null), withItemsDiscount(draft, null, null));

export const remainingItems = (draft: ItemsDraft) => draft.items.filter((item) => !draft.removed.has(item.id));

/** The typed quantity as a whole number from 1 to 9999, or null. */
export function typedQuantity(text: string): number | null {
  if (!/^\d+$/.test(text.trim())) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 1 && value <= maxOrderLineQuantity ? value : null;
}

export const hasInvalidQuantity = (draft: ItemsDraft) => remainingItems(draft).some((item) => typedQuantity(draft.quantities[item.id] ?? "") === null);

/** The final lines to save, or null while a quantity is invalid or no line is left. */
export function draftLines(draft: ItemsDraft): ItemsLine[] | null {
  const lines = remainingItems(draft).map((item) => { const discount = draft.discounts.lines[item.id];
    return { variantId: item.variantId, quantity: typedQuantity(draft.quantities[item.id] ?? ""), ...(discount !== undefined ? { discount } : {}) }; });
  return lines.length > 0 && lines.every((line): line is ItemsLine => line.quantity !== null) ? lines : null;
}

export const isDraftDirty = (draft: ItemsDraft) => draft.removed.size > 0 || draft.discounts.order !== undefined ||
  remainingItems(draft).some((item) => draft.discounts.lines[item.id] !== undefined) || draft.items.some((item) => !draft.removed.has(item.id) && (draft.quantities[item.id] ?? "") !== String(item.quantity));

/** What a lost answer left behind, read from the order: the sent lines are saved, nothing changed, or somebody else changed the items. */
export function reconcileLostSave(sent: readonly ItemsLine[], base: string, reread: OrderAggregateResponse, orderDiscount?: ManualDiscountInput | null): "saved" | "unchanged" | "changed" {
  const stored = new Map(reread.items.map((item) => [item.variantId, item]));
  const discountSaved = (line: ItemsLine) => line.discount === undefined ||
    sameDiscount(line.discount, reread.discounts?.lines.find((saved) => saved.itemId === stored.get(line.variantId)?.id)?.manual ?? null);
  if (stored.size === sent.length && sent.every((line) => stored.get(line.variantId)?.quantity === line.quantity && discountSaved(line)) &&
    (orderDiscount === undefined || sameDiscount(orderDiscount, reread.discounts?.order ?? null))) return "saved";
  return reread.revisions.items === base ? "unchanged" : "changed";
}

/** The estimated order total of the lines as typed (stored prices where the prices read failed). */
export function estimatedDraftTotal(order: OrderAggregateResponse, draft: ItemsDraft, pricing: VariantPricingById | null) {
  const lines = remainingItems(draft).flatMap((item) => { const quantity = typedQuantity(draft.quantities[item.id] ?? ""); return quantity === null ? [] : [{ item, quantity }]; });
  return estimatedOrderTotal({ ...order, discounts: draft.stored }, lines, pricing, draft.discounts);
}

const typedLines = (draft: ItemsDraft) => remainingItems(draft).map((item) => ({ item, quantity: typedQuantity(draft.quantities[item.id] ?? "") ?? item.quantity }));

/** Every amount of the edit as typed; an invalid quantity counts as the loaded one. */
export const estimateDraft = (order: OrderAggregateResponse, draft: ItemsDraft, pricing: VariantPricingById | null) =>
  estimateOrder({ ...order, discounts: draft.stored }, typedLines(draft), pricing, draft.discounts);

const variantOf = (item: OrderItem) => Object.entries(item.variantAttributes).map(([key, value]) => `${key}: ${value}`).join(" · ");

const shown = (money: { amount: number; currency: string }) => [money.amount, money.currency] as const;

/** The price of a kept line before its discounts, at the typed quantity. */
const regularOf = (draft: ItemsDraft, item: OrderItem, quantity: number, pricing: VariantPricingById | null) => estimatedUnitPrice(item, quantity, pricing,
  { regularUnitPrice: lineTermsOf({ discounts: draft.stored }, item)?.regularUnitPrice ?? item.unitPrice, promotion: null, manual: null });

type Props = { draft: ItemsDraft; pricing: VariantPricingById | null; onChange: (draft: ItemsDraft) => void; disabled: boolean; format: (amount: number, currency: string) => string;
  /** Who a discount given now is from, as its mark says it. */
  authorName: string;
  /** What the person may give, and its refresh as a form opens. */
  discountLimit?: DiscountLimitResponse; onDiscountOpen?: () => void };

/** Edit-mode rows: a quantity control and **Quitar** per item. Adding products and changing variants are not offered on mobile. */
export function OrderItemsEditor({ draft, pricing, onChange, disabled, format, authorName, discountLimit, onDiscountOpen }: Props) {
  const { t } = useTranslation();
  const [discountingId, setDiscountingId] = useState<string | null>(null);
  const formatMoney = (value: OrderItem["unitPrice"]) => format(value.amount, value.currency);
  const lastItemText = useCan("orders.cancel") ? "itemsEdit.lastItem" : "itemsEdit.lastItemAskAdministrator";
  const theme = useTheme();
  const remaining = remainingItems(draft);
  const lastItem = remaining.length === 1;
  const discounted = remaining.find((item) => item.id === discountingId);
  return <View>
    {remaining.map((item, index) => {
      const text = draft.quantities[item.id] ?? "";
      const quantity = typedQuantity(text);
      const variant = variantOf(item);
      const terms = lineTermsOf({ discounts: draft.stored }, item, draft.discounts);
      const unitPrice = estimatedUnitPrice(item, quantity ?? item.quantity, pricing, terms);
      const regular = regularOf(draft, item, quantity ?? item.quantity, pricing);
      const manual = terms?.manual ?? null;
      const stored = draft.stored?.lines.find((line) => line.itemId === item.id)?.manual;
      const mark = terms ? lineMark({ regularUnitPrice: regular, unitPrice, promotion: terms.promotion,
        manual: manual ? { ...manual, givenBy: stored && sameDiscountValue(stored.value, manual.value) ? stored.givenBy : { name: authorName } } : null }, t, formatMoney) : null;
      return <View key={item.id} style={[styles.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
        <View style={styles.identity}>
          <ThemedText style={styles.name}>{item.productName}</ThemedText>
          {variant ? <ThemedText type="small" themeColor="textSecondary">{variant}</ThemedText> : null}
          <DiscountPrice before={terms ? regular : null} after={unitPrice} format={formatMoney} plainColor="textSecondary" prefix={`${quantity ?? "—"} × `}
            suffix={quantity ? ` = ${format(...shown(estimatedAmount(item, quantity, pricing, terms)))}` : ""} />
          {mark ? <ThemedText type="small" themeColor="textSecondary">{mark}</ThemedText> : null}
        </View>
        <QuantityStepper value={text} min={1} max={maxOrderLineQuantity} disabled={disabled}
          onChange={(next) => onChange({ ...draft, quantities: { ...draft.quantities, [item.id]: next } })}
          accessibilityLabel={t("itemsEdit.quantity", { name: item.productName })} decreaseLabel={t("itemsEdit.decrease", { name: item.productName })} increaseLabel={t("itemsEdit.increase", { name: item.productName })} />
        {quantity === null ? <ThemedText type="small" style={{ color: theme.error }} accessibilityRole="alert">{t("itemsEdit.quantityInvalid")}</ThemedText> : null}
        {discountLimit?.kind !== "none" || manual ? <Button variant="ghost" disabled={disabled} accessibilityLabel={t("orderDiscounts.lineLabel", { action: t(manual ? "orderDiscounts.edit" : "orderDiscounts.line"), name: item.productName })}
          onPress={() => { onDiscountOpen?.(); setDiscountingId(item.id); }}>{t(manual ? "orderDiscounts.edit" : "orderDiscounts.line")}</Button> : null}
        <Button variant="ghost" accessibilityLabel={t("itemsEdit.removeLabel", { name: item.productName })} accessibilityHint={lastItem ? t(lastItemText) : undefined} disabled={disabled || lastItem}
          onPress={() => onChange({ ...draft, removed: new Set([...draft.removed, item.id]) })}>{t("itemsEdit.remove")}</Button>
      </View>;
    })}
    {lastItem ? <ThemedText type="small" themeColor="textSecondary" style={styles.lastItem}>{t(lastItemText)}</ThemedText> : null}
    {discounted ? <DiscountSheet subject={discounted.productName} target={lineTarget(draft, discounted, pricing)} current={lineTermsOf({ discounts: draft.stored }, discounted, draft.discounts)?.manual ?? null}
      cap={itemsDiscountCap(draft, pricing, discountLimit, discounted.id)} format={formatMoney} onApply={(discount) => { onChange(withItemsDiscount(draft, discounted.id, discount)); setDiscountingId(null); }}
      onRemove={() => { onChange(withItemsDiscount(draft, discounted.id, null)); setDiscountingId(null); }} onClose={() => setDiscountingId(null)} /> : null}
  </View>;
}

/** The cap of the form of a line (`itemId`) or of the order discount (`null`) while editing. */
export function itemsDiscountCap(draft: ItemsDraft, pricing: VariantPricingById | null, limit: DiscountLimitResponse | undefined, itemId: string | null) {
  const order = draft.discounts.order !== undefined ? draft.discounts.order : draft.stored?.order ?? null;
  return sellerCapFor(limit, { target: itemId, order: order?.value ?? null,
    saved: (itemId === null ? draft.stored?.order : storedManualOf(draft, itemId))?.value ?? null,
    lines: typedLines(draft).map(({ item, quantity }) => {
      const terms = lineTermsOf({ discounts: draft.stored }, item, draft.discounts);
      return { key: item.id, regularUnitPrice: regularOf(draft, item, quantity, pricing), quantity, promotions: terms?.promotion ? [terms.promotion] : [], manual: terms?.manual?.value ?? null };
    }) });
}

/** What the discount form of a line measures against. */
function lineTarget(draft: ItemsDraft, item: OrderItem, pricing: VariantPricingById | null): DiscountTarget {
  const quantity = typedQuantity(draft.quantities[item.id] ?? "") ?? item.quantity;
  return { kind: "line", regularUnitPrice: regularOf(draft, item, quantity, pricing), quantity,
    promotion: lineTermsOf({ discounts: draft.stored }, item)?.promotion ?? null,
    rest: (unitPrice) => {
      const others = estimateOrder({ deliveryCharge: { ...item.unitPrice, amount: 0 }, extraFeeCharge: { ...item.unitPrice, amount: 0 }, total: { ...item.unitPrice, amount: 0 }, discounts: draft.stored },
        typedLines(draft).filter((line) => line.item.id !== item.id), pricing, draft.discounts);
      if (!others) return null;
      const order = draft.discounts.order !== undefined ? draft.discounts.order : draft.stored?.order ?? null;
      const items = { amount: (Math.round(others.items.amount * 100) + Math.round(unitPrice.amount * 100) * quantity) / 100, currency: unitPrice.currency };
      return { amount: items.amount - discountOnProducts(order, items).amount, currency: items.currency };
    } };
}

const styles = StyleSheet.create({
  row: { gap: tokens.spacing["2"], paddingVertical: tokens.spacing["3"] },
  identity: { gap: 2 },
  name: { fontWeight: 600 },
  number: { fontVariant: ["tabular-nums"] },
  lastItem: { paddingBottom: tokens.spacing["2"] },
});
