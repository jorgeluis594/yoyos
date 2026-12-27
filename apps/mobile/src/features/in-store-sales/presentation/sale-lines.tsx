import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { amountOf, shortageOf, unitPriceOf, type SaleAction, type SaleLine } from "@shared/in-store-sale-lines";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { useTheme } from "@mobile/hooks/use-theme";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { ProductPhoto } from "@mobile/features/in-store-sales/presentation/product-photo";
import tokens from "../../../../../../docs/design-tokens.json";

export const quantityOf = (text: string): number | null => /^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= maxOrderLineQuantity ? Number(text) : null;

function Line({ line, dispatch }: Readonly<{ line: SaleLine; dispatch: (action: SaleAction) => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  /** The text while it is being written; a change from elsewhere takes its place. */
  const [draft, setDraft] = useState<Readonly<{ text: string; quantity: number }> | null>(null);
  const { variantId, productName, variantAttributes, imageUrl } = line.variant;
  const options = Object.values(variantAttributes).join(" · ");
  const name = [productName, options].filter(Boolean).join(" · ");
  const short = shortageOf(line);
  const each = line.quantity > 1 ? t("inStoreSale.lines.unitPrice", { price: money(unitPriceOf(line)) }) : null;
  const details = [options, each].filter(Boolean).join(" · ");
  const shown = draft && draft.quantity === line.quantity ? draft.text : String(line.quantity);
  const change = (text: string) => {
    const quantity = quantityOf(text);
    // What is not a quantity is not kept on screen: the field never shows another figure than the one charged.
    setDraft({ text: quantity === null ? "" : text, quantity: quantity ?? line.quantity });
    if (quantity !== null) dispatch({ type: "quantity", variantId, quantity });
  };
  return <View style={[styles.line, { borderBottomColor: theme.border }]}>
    <View style={styles.row}>
      <ProductPhoto name={productName} url={imageUrl} style={styles.photo} />
      <View style={styles.flex}>
        <ThemedText type="smallBold">{productName}</ThemedText>
        {details ? <ThemedText type="small" themeColor="textSecondary">{details}</ThemedText> : null}
      </View>
      <ThemedText type="smallBold" style={styles.figures}>{money(amountOf(line))}</ThemedText>
    </View>
    <View style={styles.row}>
      <View style={styles.flex}>
        {/* A blank field shows and steps from `min`: the quantity of the line. */}
        <QuantityStepper value={shown} min={shown === "" ? line.quantity : 1} max={maxOrderLineQuantity} disabled={false} onChange={change}
          accessibilityLabel={t("inStoreSale.lines.quantity", { name })} decreaseLabel={t("inStoreSale.lines.less", { name })} increaseLabel={t("inStoreSale.lines.more", { name })} />
      </View>
      <Button variant="ghost" accessibilityLabel={t("inStoreSale.lines.remove", { name })} onPress={() => dispatch({ type: "remove", variantId })}>{t("inStoreSale.lines.removeShort")}</Button>
    </View>
    {line.quantity >= maxOrderLineQuantity ? <ThemedText type="small" themeColor="textSecondary">{t("inStoreSale.lines.maxQuantity", { max: maxOrderLineQuantity })}</ThemedText> : null}
    {line.unavailable ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("inStoreSale.lines.unavailable", { name })}</ThemedText>
      : short !== null ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("inStoreSale.lines.short", { count: short })}</ThemedText> : null}
  </View>;
}

export function SaleLines({ lines, dispatch }: Readonly<{ lines: readonly SaleLine[]; dispatch: (action: SaleAction) => void }>) {
  const { t } = useTranslation();
  if (lines.length === 0) return <ThemedText themeColor="textSecondary" style={styles.empty}>{t("inStoreSale.lines.empty")}</ThemedText>;
  return <View>{lines.map((line) => <Line key={line.variant.variantId} line={line} dispatch={dispatch} />)}</View>;
}

const styles = StyleSheet.create({
  line: { gap: tokens.spacing["2"], paddingVertical: tokens.spacing["3"], borderBottomWidth: tokens.sizing.borderWidth },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
  photo: { width: 48, height: 56, borderRadius: tokens.radius.control },
  flex: { flex: 1, minWidth: 0 },
  figures: { fontVariant: ["tabular-nums"] },
  empty: { paddingVertical: tokens.spacing["6"], textAlign: "center" },
});
