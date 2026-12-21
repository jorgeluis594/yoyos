import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { OrderReviewResponse } from "@shared/contracts/order-review";
import { mentionedPriceNote } from "@shared/mentioned-price";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { DoubtBadge } from "@mobile/features/orders/presentation/doubt-badge";
import { lowerFirst, reasonText, type ReasonContext } from "@mobile/features/orders/presentation/order-review-model";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type Order = OrderAggregateResponse;
type Doubts = ReadonlyMap<string, readonly OrderReviewResponse["doubtful"][number][]>;

/** The two letters on the product tile: the first letters of its first two words. */
export const productInitials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0).toUpperCase()).join("");

type Props = Readonly<{
  order: Order;
  format: (value: Order["total"]) => string;
  reasonContext: ReasonContext;
  doubts: Doubts;
  /** «Editar» starts the current edit flow; absent when the products cannot be edited or are being edited. */
  onEdit?: () => void;
  editDisabled: boolean;
  /** Why the products cannot change (shipped or delivered), or null. */
  lockedText: string | null;
  /** How the last edit ended. */
  notice: string | null;
  /** The item editor while editing; it replaces the rows. */
  editor: ReactNode;
  /** The latest message change and «Ver N cambios». */
  foot: ReactNode;
}>;

/** «Productos»: one row per item with its tile, quantity × price and subtotal; no totals here. */
export function OrderDetailProductsCard({ order, format, reasonContext, doubts, onEdit, editDisabled, lockedText, notice, editor, foot }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View style={styles.header}>
      <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t("orderDetail.products")}</ThemedText>
      {onEdit ? <Button variant="ghost" disabled={editDisabled} accessibilityLabel={t("itemsEdit.edit")} onPress={onEdit}>{t("orderDetail.edit")}</Button> : null}
    </View>
    {lockedText ? <ThemedText type="small" themeColor="textSecondary">{lockedText}</ThemedText> : null}
    {notice ? <ThemedText accessibilityLiveRegion="polite">{notice}</ThemedText> : null}
    {editor ?? order.items.map((item, index) => {
      const note = mentionedPriceNote(item);
      const noteText = note ? t("mentionedPrice", { count: note.units, amount: format({ amount: note.amount, currency: item.unitPrice.currency }) }) : null;
      const variant = Object.entries(item.variantAttributes).map(([key, value]) => `${key}: ${value}`).join(" · ");
      const doubt = doubts.get(item.id)?.[0]?.change.decision;
      const doubtReason = doubt?.kind === "doubtful" ? lowerFirst(reasonText(doubt.reason, reasonContext)) : null;
      const plainLabel = [[item.productName, variant, item.sku ? `SKU ${item.sku}` : null, t("orderItemDetailLabel", { quantity: item.quantity, unit: format(item.unitPrice), subtotal: format(item.subtotal) })].filter(Boolean).join(", "), noteText].filter(Boolean).join(". ");
      const label = doubtReason ? t("orderReview.doubtOf", { item: plainLabel, reason: doubtReason }) : plainLabel;
      return <View key={item.id} accessible accessibilityLabel={label} style={[styles.product, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }]}>
        <View style={[styles.tile, { backgroundColor: theme.secondary }]}>
          <ThemedText type="smallBold" themeColor="textSecondary">{productInitials(item.productName)}</ThemedText>
        </View>
        <View style={styles.identity}>
          <ThemedText style={styles.semibold}>{item.productName}</ThemedText>
          {variant ? <ThemedText type="small" themeColor="textSecondary">{variant}</ThemedText> : null}
          {item.sku ? <ThemedText type="small" themeColor="textSecondary">SKU {item.sku}</ThemedText> : null}
          <ThemedText type="small" themeColor="textSecondary">{t("orderDetail.quantityPrice", { quantity: item.quantity, price: format(item.unitPrice) })}</ThemedText>
          {noteText ? <ThemedText type="small" themeColor="textSecondary">{noteText}</ThemedText> : null}
          {doubtReason ? <><DoubtBadge /><ThemedText type="small" themeColor="textSecondary">{doubtReason}</ThemedText></> : null}
        </View>
        <ThemedText style={styles.amount}>{format(item.subtotal)}</ThemedText>
      </View>;
    })}
    {foot}
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: tokens.radius.card, paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["1"], paddingBottom: tokens.spacing["3"], gap: tokens.spacing["1"] },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], minHeight: tokens.sizing.touchTargetMinSize },
  product: { flexDirection: "row", alignItems: "flex-start", gap: tokens.spacing["3"], paddingVertical: tokens.spacing["3"] },
  tile: { width: 40, height: 40, borderRadius: tokens.radius.control, alignItems: "center", justifyContent: "center" },
  identity: { flex: 1, gap: 2 },
  amount: { fontVariant: ["tabular-nums"], textAlign: "right", flexShrink: 0 },
  flex: { flex: 1 }, semibold: { fontWeight: "600" },
});
