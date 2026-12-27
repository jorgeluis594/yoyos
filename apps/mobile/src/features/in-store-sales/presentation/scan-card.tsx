import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { shortageOf, unitPriceOf } from "@shared/in-store-sale-lines";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { useTheme } from "@mobile/hooks/use-theme";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { ProductPhoto } from "@mobile/features/in-store-sales/presentation/product-photo";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import type { LastRead } from "@mobile/features/in-store-sales/presentation/use-scanned-reads";
import tokens from "../../../../../../docs/design-tokens.json";

/** Below the camera: the last product read, where a wrong one is corrected, or why nothing was added. */
export function ScanCard({ last }: Readonly<{ last: LastRead }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  const { lines, dispatch } = useInStoreSale();
  if (!last) return null;
  if (last.kind === "nothing") {
    return <View accessibilityRole="alert" style={[styles.card, { backgroundColor: theme.warningSurface }]}>
      <ThemedText>{last.reason}</ThemedText>
    </View>;
  }
  const line = lines.find((item) => item.variant.variantId === last.variantId);
  if (!line) return null;
  const { variantId, productName, variantAttributes, imageUrl } = line.variant;
  const options = Object.values(variantAttributes).join(" · ");
  const name = [productName, options].filter(Boolean).join(" · ");
  const short = shortageOf(line);
  // Below one unit the line leaves the sale; what is not a quantity changes nothing.
  const change = (text: string) => {
    const quantity = /^\d{1,4}$/.test(text) ? Number(text) : null;
    if (quantity === 0) dispatch({ type: "remove", variantId });
    else if (quantity !== null && quantity <= maxOrderLineQuantity) dispatch({ type: "quantity", variantId, quantity });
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
    <QuantityStepper value={String(line.quantity)} min={0} max={maxOrderLineQuantity} disabled={false} onChange={change}
      accessibilityLabel={t("inStoreSale.lines.quantity", { name })} decreaseLabel={t("inStoreSale.lines.less", { name })} increaseLabel={t("inStoreSale.lines.more", { name })} />
    {short !== null ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("inStoreSale.lines.short", { count: short })}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { gap: tokens.spacing["2"], padding: tokens.spacing["3"], borderRadius: tokens.radius.control },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
  photo: { width: 48, height: 56, borderRadius: tokens.radius.control },
  flex: { flex: 1, minWidth: 0 },
  figures: { fontVariant: ["tabular-nums"] },
});
