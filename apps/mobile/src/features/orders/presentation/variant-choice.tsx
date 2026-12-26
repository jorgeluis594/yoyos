import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { attributeNames, chooseValue, choiceQuantity, chosenVariant, valueOptions, variantAmount, variantPrice, type ChosenValues, type PickerProduct, type PickerVariant } from "@mobile/features/orders/domain/variant-choice";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { ProductTile } from "@mobile/features/orders/presentation/product-tile";
import { useTheme } from "@mobile/hooks/use-theme";

type Props = Readonly<{
  product: PickerProduct;
  values: ChosenValues;
  quantity: string;
  onChange: (next: Readonly<{ values: ChosenValues; quantity: string }>) => void;
  /** Variants core refused because they stopped being sold. */
  unavailable: ReadonlySet<string>;
  /** While it saves, or while the answer is in doubt, nothing can be changed. */
  blocked: boolean;
  saving: boolean;
  format: (value: Money) => string;
  onAdd: (variant: PickerVariant, quantity: number) => void;
  /** What stands between the choice and its button, such as how the last press ended. */
  children?: ReactNode;
  /** At the end of the product's row, such as **Cambiar**. */
  headerAction?: ReactNode;
  /** Places the parts apart, so the button can stay on screen while the values scroll. */
  layout?: (parts: Readonly<{ values: ReactNode; quantity: ReactNode; button: ReactNode }>) => ReactNode;
}>;

/** The choice of the values, their stock and the quantity of one product, and the button that adds it. */
export function VariantChoice({ product, values, quantity, onChange, unavailable, blocked, saving, format, onAdd, children, headerAction, layout }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const variant = chosenVariant(product, values, unavailable);
  const typed = choiceQuantity(quantity);
  const shown = variant ?? product.variants[0];
  const price = shown ? variantPrice(product, shown, typed.quantity ?? 1) : null;
  const header = <View style={styles.product}>
    <ProductTile name={product.name} url={product.photoUrl} />
    <View style={styles.flex}>
      <ThemedText type="smallBold">{product.name}</ThemedText>
      {price ? <DiscountPrice before={price.regular} after={price.reduced} format={format} /> : null}
    </View>
    {headerAction}
  </View>;
  const groups = attributeNames(product).map(name => <View key={name} style={styles.group}>
    <ThemedText type="small" themeColor="textSecondary">{name}</ThemedText>
    <ChipGroup variant="tiles" accessibilityLabel={name} disabled={blocked} value={values[name] ?? null}
      onValueChange={value => onChange({ values: chooseValue(product, values, name, value), quantity })}
      options={valueOptions(product, values, name, unavailable).map(option => ({ value: option.value, label: option.value, disabled: !option.sold,
        description: !option.sold ? t("productSearch.notSold") : option.stock === null ? undefined : option.stock > 0 ? t("productSearch.inStock", { count: option.stock }) : t("productSearch.outOfStock") }))} />
  </View>);
  const stepper = <>
    <QuantityStepper value={quantity} min={1} max={maxOrderLineQuantity} disabled={blocked} onChange={next => onChange({ values, quantity: next })}
      accessibilityLabel={t("productSearch.quantityOf", { name: product.name })} decreaseLabel={t("productSearch.decrease", { name: product.name })} increaseLabel={t("productSearch.increase", { name: product.name })} />
    {typed.aboveLimit ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("productSearch.aboveLimit", { max: maxOrderLineQuantity })}</ThemedText> : null}
  </>;
  // Saving is told in words, so the button does not take the spinner that hides its label.
  const button = <Button busy={saving} disabled={blocked || saving || !variant || typed.quantity === null} onPress={() => { if (variant && typed.quantity !== null) onAdd(variant, typed.quantity); }}>
    {saving ? t("productSearch.adding") : variant && typed.quantity !== null ? t("productSearch.addAmount", { amount: format(variantAmount(product, variant, typed.quantity)) }) : t("productSearch.add")}
  </Button>;
  if (layout) return <>{layout({ values: <View style={styles.values}>{header}{groups}</View>, quantity: stepper, button })}</>;
  return <View style={styles.choice}>
    {header}
    {groups}
    <View style={styles.group}>
      <ThemedText type="small" themeColor="textSecondary">{t("productSearch.quantity")}</ThemedText>
      {stepper}
    </View>
    {children}
    {button}
  </View>;
}

const styles = StyleSheet.create({
  choice: { gap: 16, paddingHorizontal: 8 },
  product: { flexDirection: "row", alignItems: "center", gap: 12 },
  values: { gap: 12 },
  group: { gap: 8 },
  flex: { flex: 1 },
});
