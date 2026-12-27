import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { shortageOf, unitPriceOf, type SaleLine } from "@shared/in-store-sale-lines";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { useTheme } from "@mobile/hooks/use-theme";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { ProductPhoto } from "@mobile/features/in-store-sales/presentation/product-photo";
import { quantityOf } from "@mobile/features/in-store-sales/presentation/sale-lines";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import type { LastRead } from "@mobile/features/in-store-sales/presentation/use-scanned-reads";
import tokens from "../../../../../../docs/design-tokens.json";

/** The product of the last read, where a wrong one is corrected. */
function ProductRead({ line }: Readonly<{ line: SaleLine }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  const { dispatch } = useInStoreSale();
  /** The text while it is being written; a change from elsewhere takes its place. */
  const [draft, setDraft] = useState<Readonly<{ text: string; quantity: number }> | null>(null);
  const { variantId, productName, variantAttributes, imageUrl } = line.variant;
  const options = Object.values(variantAttributes).join(" · ");
  const name = [productName, options].filter(Boolean).join(" · ");
  const short = shortageOf(line);
  const shown = draft && draft.quantity === line.quantity ? draft.text : String(line.quantity);
  const change = (text: string) => {
    // **−** at one unit takes the product out of the sale; a 0 written in a cleared field changes nothing.
    if (text === "0" && shown === "1") return dispatch({ type: "remove", variantId });
    const quantity = quantityOf(text);
    setDraft({ text: quantity === null ? "" : text, quantity: quantity ?? line.quantity });
    if (quantity !== null) dispatch({ type: "quantity", variantId, quantity });
  };
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
    <View style={styles.row}>
      <ProductPhoto name={productName} url={imageUrl} style={styles.photo} />
      <View style={styles.flex}>
        <ThemedText type="smallBold">{productName}</ThemedText>
        {options ? <ThemedText type="small" themeColor="textSecondary">{options}</ThemedText> : null}
      </View>
      <ThemedText type="smallBold" style={styles.figures}>{money(unitPriceOf(line))}</ThemedText>
    </View>
    {/* A blank field shows and steps from `min`: the quantity of the line. At one unit, **−** goes down to 0. */}
    <QuantityStepper value={shown} min={shown === "" ? line.quantity : shown === "1" ? 0 : 1} max={maxOrderLineQuantity} disabled={false} onChange={change}
      accessibilityLabel={t("inStoreSale.lines.quantity", { name })} decreaseLabel={t("inStoreSale.lines.less", { name })} increaseLabel={t("inStoreSale.lines.more", { name })} />
    {short !== null ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("inStoreSale.lines.short", { count: short })}</ThemedText> : null}
  </View>;
}

/** Below the camera: the last product read, or why nothing was added. */
export function ScanCard({ last }: Readonly<{ last: LastRead }>) {
  const theme = useTheme();
  const { lines } = useInStoreSale();
  if (!last) return null;
  if (last.kind === "nothing") {
    return <View accessibilityRole="alert" style={[styles.card, { backgroundColor: theme.warningSurface }]}>
      {/* A QR can hold a very long text, which must not push **Listo** off the screen. */}
      <ThemedText numberOfLines={5}>{last.reason}</ThemedText>
    </View>;
  }
  const line = lines.find((item) => item.variant.variantId === last.variantId);
  return line ? <ProductRead key={last.variantId} line={line} /> : null;
}

const styles = StyleSheet.create({
  card: { gap: tokens.spacing["2"], padding: tokens.spacing["3"], borderRadius: tokens.radius.control },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
  photo: { width: 48, height: 56, borderRadius: tokens.radius.control },
  flex: { flex: 1, minWidth: 0 },
  figures: { fontVariant: ["tabular-nums"] },
});
