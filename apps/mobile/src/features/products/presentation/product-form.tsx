import { useEffect, useRef, type ReactNode } from "react";
import { AccessibilityInfo, findNodeHandle, ScrollView, StyleSheet, Switch, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import type { EditorDraft } from "@shared/product-variants";
import type { Currency } from "@shared/money";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { ProductPhotosStrip } from "@mobile/features/products/presentation/product-photos-strip";
import { messageTarget, type PhotoFieldController } from "@mobile/features/products/presentation/use-photo-field";
import { ProductTopBar } from "@mobile/features/products/presentation/product-top-bar";
import { StockMovementsLink } from "./stock-movements-link";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import type { Product } from "@mobile/features/products/domain/product";
import type { CategoryChip } from "@shared/product-categories";
import { ProductCategoriesCard } from "./product-categories-card";
import type { CategorySource } from "./use-category-source";
import type { StockField } from "./use-stock-scope";
import { VariantsCard } from "./variants-card";
import { VolumePricesLink } from "./volume-prices-link";
import { editorSummary } from "./product-editor-summary";
import tokens from "../../../../../../docs/design-tokens.json";

export type ProductFormValues = Readonly<{ name: string; description: string; sku: string; salePrice: string; purchasePrice: string; stock: string; hidden: boolean }>;
export type ProductFormField = Exclude<keyof ProductFormValues, "hidden"> | "form" | "volumePrices" | "categories";

export { formEdges } from "./form-edges";

export function ProductForm({
  title, headerAction, notice, values, setValue, setHidden, currency, current, draft, errorCount, photos, categories, setCategories, categorySource, errors, disabled, onSave, onClose, onReviewCatalog, onReload, onEditOptions, onOpenVariants, volumeCount, onOpenVolumePrices, saving, conflict, uncertain, changed, warehouseField, stockField,
}: {
  title: string;
  headerAction?: ReactNode;
  /** A confirmation of the last save, shown above the form. */
  notice?: ReactNode;
  values: ProductFormValues;
  setValue: (field: Exclude<keyof ProductFormValues, "hidden">, value: string) => void;
  setHidden: (hidden: boolean) => void;
  currency: Currency;
  current?: Product;
  draft: EditorDraft;
  /** Rows the last rejected save marked. */
  errorCount: number;
  photos: PhotoFieldController;
  /** The chips of the «Categorías» card, as typed; a name without id is created when the product is saved. */
  categories: readonly CategoryChip[];
  setCategories: (chips: readonly CategoryChip[]) => void;
  categorySource: CategorySource;
  errors: Partial<Record<ProductFormField, string>>;
  disabled: boolean;
  onSave: () => void;
  onClose: () => void;
  onReviewCatalog: () => void;
  /** Reloads the saved product, after the discard confirmation. */
  onReload?: () => void;
  onEditOptions: () => void;
  onOpenVariants: () => void;
  /** Volume prices of the product without options, counting what was typed on their screen. */
  volumeCount: number;
  onOpenVolumePrices: () => void;
  saving: boolean;
  conflict?: boolean;
  uncertain?: boolean;
  /** The save was rejected because the product changed since it was opened. */
  changed?: boolean;
  /** The warehouse selector of a product without options, above its stock; with options it is in «Variantes». */
  warehouseField?: ReactNode;
  /** Whose units the stock is, when the person chooses among several warehouses. */
  stockField?: StockField | undefined;
}) {
  const page = useRef<ScrollView>(null);
  const revealNonce = photos.focus?.reveal ? photos.focus.nonce : null;
  // A save that the photos block shows its message above the strip, so the form returns to its top.
  useEffect(() => { if (revealNonce !== null) page.current?.scrollTo({ y: 0, animated: true }); }, [revealNonce]);
  const message = useRef<View>(null);
  const messageNonce = photos.focus?.target === messageTarget ? photos.focus.nonce : null;
  // A photo rejection that no thumbnail can carry is read from the form-level message above the strip.
  useEffect(() => {
    if (messageNonce === null) return;
    const timer = setTimeout(() => { const tag = message.current ? findNodeHandle(message.current) : null; if (tag) AccessibilityInfo.setAccessibilityFocus(tag); }, 250);
    return () => clearTimeout(timer);
  }, [messageNonce]);
  const hasOptions = draft.options.length > 0;
  const summary = editorSummary(draft);
  const stockHelp = stockField?.help(current?.variants[0]?.id ?? null);
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  // Paired fields wrap their labels under enlarged text, so they stack to keep each input aligned with its label.
  const { fontScale } = useWindowDimensions();
  const fieldColumn = [styles.column, fontScale > 1.15 && styles.stacked];
  const locale = i18n.language === 'pt-BR' ? 'pt-BR' : 'es-PE';
  const price = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const card = [styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }];
  return <View style={styles.layout}>
    <ProductTopBar title={title} onClose={onClose} closeDisabled={saving}>
      {headerAction}
      <Button onPress={onSave} loading={saving} disabled={disabled}>{t('save')}</Button>
    </ProductTopBar>
    <ScrollView ref={page} style={styles.scroll} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      {notice}
      {errors.form ? <View ref={message} accessible><ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{errors.form}</ThemedText></View> : null}
      <View style={styles.toggle}>
        <ThemedText type="small">{t('hideProduct')}</ThemedText>
        <Switch accessibilityLabel={t('hideProduct')} value={values.hidden} disabled={disabled} hitSlop={10}
          trackColor={{ true: theme.primary }} onValueChange={setHidden} />
      </View>
      <ProductPhotosStrip photos={photos} disabled={disabled} />
      <FieldGroup style={card}>
        <Field required invalid={!!errors.name} disabled={disabled}>
          <FieldLabel>{t('name')}</FieldLabel><Input value={values.name} onChangeText={(value) => setValue("name", value)} maxLength={200} placeholder={t('productNamePlaceholder')} accessibilityLabel={t('name')} />
          {errors.name ? <FieldError>{errors.name}</FieldError> : null}
        </Field>
        <Field invalid={!!errors.description} disabled={disabled}>
          <FieldLabel>{t('descriptionLabel')}</FieldLabel><Input multiline style={styles.descriptionInput} value={values.description} onChangeText={(value) => setValue("description", value)} maxLength={5000} placeholder={t('optionalDescription')} accessibilityLabel={t('descriptionLabel')} />
          {errors.description ? <FieldError>{errors.description}</FieldError> : null}
        </Field>
      </FieldGroup>
      {!hasOptions ? <View style={card}>
        <View style={styles.cardTitle}>
          <ThemedText type="small" accessibilityRole="header" style={styles.cardHeading}>{t('price')}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">{currency}</ThemedText>
        </View>
        <FieldGroup style={styles.columns}>
          <Field style={fieldColumn} required invalid={!!errors.salePrice} disabled={disabled}>
            <FieldLabel>{t('salePrice')}</FieldLabel><Input value={values.salePrice} onChangeText={(value) => setValue("salePrice", value)} keyboardType="decimal-pad" placeholder="0.00" accessibilityLabel={t('salePriceLabel', { currency })} style={styles.amount} />
            {errors.salePrice ? <FieldError>{errors.salePrice}</FieldError> : null}
            <VolumePricesLink count={volumeCount} review={!!errors.volumePrices} disabled={disabled} onPress={onOpenVolumePrices} />
          </Field>
          <Field style={fieldColumn} invalid={!!errors.purchasePrice} disabled={disabled}>
            <FieldLabel>{t('costShort')}</FieldLabel><Input value={values.purchasePrice} onChangeText={(value) => setValue("purchasePrice", value)} keyboardType="decimal-pad" placeholder="0.00" accessibilityLabel={t('purchasePriceLabel', { currency })} style={styles.amount} />
            {errors.purchasePrice ? <FieldError>{errors.purchasePrice}</FieldError> : null}
          </Field>
        </FieldGroup>
      </View> : null}
      {draft.saved && hasOptions && summary.active === 0 ? <View style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        <ThemedText type="small" style={{ color: theme.warning }}>{t('noVariantOnSale')}</ThemedText>
      </View> : null}
      <VariantsCard draft={draft} warehouseName={stockField?.warehouseName ?? null} disabled={disabled} errorCount={errorCount} formatPrice={(amount) => price.format(amount)} onEditOptions={onEditOptions} onOpenVariants={onOpenVariants} />
      <View style={card}>
        <ThemedText type="small" accessibilityRole="header" style={styles.cardHeading}>{t('inventory')}</ThemedText>
        {hasOptions ? null : warehouseField}
        {hasOptions ? <Field disabled>
          <FieldLabel>{stockField?.label ?? t('stock')}</FieldLabel>
          <QuantityStepper value={String(summary.stock)} onChange={() => {}} disabled
            accessibilityLabel={t('readonlyStock', { count: summary.stock })} decreaseLabel={t('decreaseStock')} increaseLabel={t('increaseStock')} />
          <ThemedText type="small" themeColor="textSecondary">{draft.saved ? t('stockSumActive') : t('stockSum')}</ThemedText>
        </Field> : <FieldGroup style={styles.columns}>
          <Field style={fieldColumn} invalid={!!errors.sku} disabled={disabled}>
            <FieldLabel>SKU</FieldLabel><Input value={values.sku} onChangeText={(value) => setValue("sku", value)} maxLength={100} placeholder={t('optional')} accessibilityLabel={t('optionalSku')} autoCapitalize="characters" />
            {errors.sku ? <FieldError>{errors.sku}</FieldError> : null}
          </Field>
          <Field style={fieldColumn} invalid={!!errors.stock} disabled={disabled || stockField?.readOnly === true}>
            <FieldLabel>{stockField?.label ?? (current ? t('stock') : t('initialStock'))}</FieldLabel>
            <QuantityStepper value={values.stock} onChange={(value) => setValue("stock", value)} disabled={disabled || stockField?.readOnly === true}
              accessibilityLabel={stockField?.label ?? (current ? t('stock') : t('optionalInitialStock'))} decreaseLabel={t('decreaseStock')} increaseLabel={t('increaseStock')} />
            {errors.stock ? <FieldError>{errors.stock}</FieldError> : null}
            {current && stockHelp ? <FieldDescription>{stockHelp}</FieldDescription> : null}
            {current?.variants[0] ? <StockMovementsLink variantId={current.variants[0].id} /> : null}
          </Field>
        </FieldGroup>}
      </View>
      <ProductCategoriesCard chips={categories} onChange={setCategories} source={categorySource} error={errors.categories} disabled={disabled} />
      {conflict ? <Button variant="secondary" onPress={onReviewCatalog}>{t('backToCatalog')}</Button> : null}
      {(uncertain || changed) && onReload ? <Button variant="secondary" onPress={onReload}>{t('reloadProduct')}</Button> : null}
      <SafeAreaView edges={["bottom"]} />
    </ScrollView>
  </View>;
}

const styles = StyleSheet.create({
  layout: { flex: 1 }, scroll: { flex: 1 },
  page: { gap: tokens.spacing["3"], padding: tokens.spacing["4"], paddingBottom: tokens.spacing["8"] },
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, padding: tokens.spacing["4"], gap: tokens.spacing["4"] },
  cardTitle: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: tokens.spacing["2"] },
  cardHeading: { fontWeight: 600 },
  toggle: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: tokens.spacing["3"], minHeight: tokens.sizing.touchTargetMinSize },
  descriptionInput: { minHeight: 88, textAlignVertical: "top" },
  columns: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["3"] },
  column: { flexGrow: 1, flexBasis: 136, minWidth: 0 },
  stacked: { flexBasis: "100%" },
  amount: { fontVariant: ["tabular-nums"] },
  notice: { borderRadius: tokens.radius.control, padding: tokens.spacing["3"] },
});
