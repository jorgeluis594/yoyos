import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { SaleVariant } from "@shared/in-store-sale";
import { shortageOf, unitPriceOf } from "@shared/in-store-sale-lines";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { useTheme } from "@mobile/hooks/use-theme";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { Sheet } from "@mobile/features/in-store-sales/presentation/sheet";
import tokens from "../../../../../../docs/design-tokens.json";

type Question = Readonly<{ variant: SaleVariant; onConfirm: (quantity: number) => void }>;

function Quantity({ variant, onConfirm }: Question) {
  const { t } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  const line = useInStoreSale().lineOf(variant.variantId);
  const [start] = useState(line?.quantity ?? 0);
  /** The last quantity written; the field is blank while what it holds is none. */
  const [draft, setDraft] = useState({ quantity: start, blank: false });
  const shown = { variant: line?.variant ?? variant, quantity: draft.quantity, short: line?.short ?? null, unavailable: false };
  const { productName, variantAttributes } = shown.variant;
  const options = Object.values(variantAttributes).join(" · ");
  const name = [productName, options].filter(Boolean).join(" · ");
  const short = shortageOf(shown);
  const change = (text: string) => setDraft(/^\d{1,4}$/.test(text) && Number(text) <= maxOrderLineQuantity
    ? { quantity: Number(text), blank: false } : { quantity: draft.quantity, blank: true });

  return <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
    <View style={styles.row}>
      <View style={styles.flex}>
        <ThemedText type="smallBold">{productName}</ThemedText>
        {options ? <ThemedText type="small" themeColor="textSecondary">{options}</ThemedText> : null}
      </View>
      <ThemedText type="smallBold" style={styles.figures}>{money(unitPriceOf(shown))}</ThemedText>
    </View>
    {/* A blank field shows and steps from `min`: the last quantity written. */}
    <QuantityStepper value={draft.blank ? "" : String(draft.quantity)} min={draft.blank ? draft.quantity : 0} max={maxOrderLineQuantity} disabled={false} onChange={change}
      accessibilityLabel={t("inStoreSale.lines.quantity", { name })} decreaseLabel={t("inStoreSale.lines.less", { name })} increaseLabel={t("inStoreSale.lines.more", { name })} />
    {draft.quantity >= maxOrderLineQuantity ? <ThemedText type="small" themeColor="textSecondary">{t("inStoreSale.lines.maxQuantity", { max: maxOrderLineQuantity })}</ThemedText> : null}
    {short !== null ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("inStoreSale.lines.short", { count: short })}</ThemedText> : null}
    <Button disabled={draft.blank} onPress={() => onConfirm(draft.quantity)}>{t("inStoreScan.confirm")}</Button>
  </ScrollView>;
}

/** How many units of a product read again the sale has. Nothing changes until it is confirmed. */
export function QuantitySheet({ variant, onConfirm, onClose }: Question & Readonly<{ onClose: () => void }>) {
  const { t } = useTranslation();
  // One modal for all the questions: only its content starts over with each product.
  return <Sheet title={t("inStoreScan.howMany")} closeLabel={t("inStoreScan.cancel")} onClose={onClose}>
    <Quantity key={variant.variantId} variant={variant} onConfirm={onConfirm} />
  </Sheet>;
}

const styles = StyleSheet.create({
  body: { padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
  flex: { flex: 1, minWidth: 0 },
  figures: { fontVariant: ["tabular-nums"] },
});
