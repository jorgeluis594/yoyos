/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { combinationLabel, type EditorRow, type EditorTier } from "@shared/product-variants";
import { salePriceConflict } from "@shared/volume-prices";
import type { Result } from "@shared/result";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { variants } from "@mobile/features/products/composition";
import type { CopyCount } from "@mobile/features/printing/composition";
import type { VariantActionError, VariantPatch } from "../application/variant-operations";
import type { Product, VariantId } from "../domain/product";
import { uncertainCodes } from "./product-form-state";
import { ProductPrintSheet, useStartProductPrint } from "./product-print-sheet";
import { useProductEditor } from "./product-editor-state";
import { InlineNotice } from "./inline-notice";
import { VariantQr } from "./variant-qr";
import { variantIssueText } from "./variant-row-issues";
import { checkVariantForm, sameTiers, type FieldErrors, type VariantForm } from "./variant-fields";
import { StockMovementsLink } from "./stock-movements-link";
import { heldText } from "./stock-held-text";
import type { StockField } from "./use-stock-scope";
import type { StockWarehouse } from "./use-stock-places";
import { withProductStock } from "../domain/product-editor";
import { VolumePricesLink } from "./volume-prices-link";
import { moneyText, saleConflictText } from "./volume-price-texts";
import { isOnline } from "@mobile/shared/infrastructure/is-online";
import { announceFocus } from "@mobile/components/announce-focus";
import tokens from "../../../../../../docs/design-tokens.json";

type Busy = "save" | "deactivate" | "activate" | "delete" | null;
type Notice = Readonly<{ text: string; error: boolean }>;

const money = (amount: number | null) => amount === null ? "" : amount.toFixed(2);
export type { VariantForm } from "./variant-fields";
/** The fields as the row shows them: pending product edits included. */
export const formOf = (row: Pick<EditorRow, "salePrice" | "purchasePrice" | "stock" | "sku">): VariantForm =>
  ({ salePrice: row.salePrice === 0 ? "" : money(row.salePrice), purchasePrice: money(row.purchasePrice), stock: String(row.stock), sku: row.sku ?? "" });
export const sameForm = (a: VariantForm, b: VariantForm) => a.salePrice === b.salePrice && a.purchasePrice === b.purchasePrice && a.stock === b.stock && a.sku === b.sku;

type PricingIssue = Readonly<{ field: string; reason: string; minQuantity?: number; minimum?: number }>;
const isPricingIssue = (issue: PricingIssue) => issue.field.split(".").includes("volumePrices") || issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE";

/** What core refused about the prices: the sale price conflict under Precio de venta, a refused tier as a text of the row. */
function refusedPricing(issues: readonly PricingIssue[], format: (amount: number) => string, t: (key: string, options?: Record<string, unknown>) => string):
  readonly Readonly<{ field: "salePrice" | null; text: string }>[] {
  return issues.filter(isPricingIssue).map((issue) => issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" && issue.minQuantity !== undefined && issue.minimum !== undefined
    ? { field: "salePrice" as const, text: saleConflictText({ minQuantity: issue.minQuantity, unitPrice: issue.minimum }, format, t) }
    : { field: null, text: t("volumePricesRefused") });
}

/** A row marked because its pending price is not above a tier: the expanded editor shows that under Precio de venta and points the link at the tiers, instead of repeating the collapsed text. */
function tierMarkOf(rowError: string | undefined, row: EditorRow, form: VariantForm, tiers: readonly EditorTier[], format: (amount: number) => string,
  t: (key: string, options?: Record<string, unknown>) => string): Readonly<{ marked: boolean; salePrice: string | undefined }> {
  const marked = rowError !== undefined && row.salePrice > 0 && salePriceConflict(row.salePrice, tiers) !== null;
  if (!marked) return { marked: false, salePrice: undefined };
  const sale = checkVariantForm(form, "invalid", t).values.salePrice;
  const conflict = sale === null ? null : salePriceConflict(sale, tiers);
  return { marked: true, salePrice: conflict ? saleConflictText(conflict, format, t) : undefined };
}

/** The patch of what differs from what Yoyos last answered, or the field texts that stop it before sending. */
function patchOf(form: VariantForm, original: NonNullable<EditorRow["original"]>, tiers: readonly EditorTier[], t: (key: string, options?: Record<string, unknown>) => string):
  Readonly<{ patch: VariantPatch; errors: FieldErrors }> {
  const { values, errors } = checkVariantForm(form, "invalid", t);
  const { salePrice: sale, purchasePrice: purchase, stock, sku } = values;
  const patch: VariantPatch = {
    ...(sku !== original.sku ? { sku } : {}),
    ...(sale !== null && sale !== original.salePrice ? { salePrice: sale } : {}),
    ...(form.purchasePrice.trim() === "" ? original.purchasePrice !== null ? { purchasePrice: null } : {} : purchase !== null && purchase !== original.purchasePrice ? { purchasePrice: purchase } : {}),
    ...(stock !== null && stock !== original.stock ? { stock } : {}),
    // The full list, only when the seller changed it; an empty list removes them.
    ...(sameTiers(tiers, original.volumePrices) ? {} : { volumePrices: tiers.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice })) }),
  };
  return { patch, errors };
}

export { announceFocus };

type Props = Readonly<{
  product: Product;
  row: EditorRow & Readonly<{ id: string; original: NonNullable<EditorRow["original"]> }>;
  form: VariantForm;
  onChange: (form: VariantForm) => void;
  /** The row's volume prices as the seller left them on their screen: pending until Guardar variante. */
  tiers: readonly EditorTier[];
  onOpenTiers: () => void;
  /** The row has typed values that differ from what it showed when opened. */
  typed: boolean;
  /** The product has edits waiting for its own Guardar. */
  pendingEdits: boolean;
  /** The warehouse whose count the row shows and saves; `null` when it is the sum of all or none is named. */
  warehouse: StockWarehouse | null;
  stockField: StockField | undefined;
  /** The warehouse was refused: the person's own are read again. */
  onWarehouseRefused: () => void;
  onBusy: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: () => void;
  onDeleted: () => void;
  onReload: () => void;
}>;

/** The expanded saved row: its fields, and the actions that act on the server at once. Only one is mounted at a time. */
export function VariantRowEditor({ product, row, form, onChange, tiers, onOpenTiers, typed, pendingEdits, warehouse, stockField, onWarehouseRefused, onBusy, onCancel, onSaved, onDeleted, onReload }: Props) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const editor = useProductEditor();
  const startPrint = useStartProductPrint();
  const [busy, setBusy] = useState<Busy>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  /** The link points at the tiers: the price is not above one, or core refused them. */
  const [tiersReview, setTiersReview] = useState(false);
  /** Prices the seller has left once: only then does a wrong one show, so typing «12.» is not flagged. */
  const [left, setLeft] = useState<Readonly<Partial<Record<"salePrice" | "purchasePrice", boolean>>>>({});
  const [blockedDelete, setBlockedDelete] = useState<string | null>(null);
  const [gone, setGone] = useState(false);
  const [printing, setPrinting] = useState(false);
  // `busy` only changes after the connection check, so it cannot stop a second tap that arrives during it.
  const acting = useRef(false);
  const firstField = useRef<View>(null);
  useEffect(() => { announceFocus(firstField.current); }, []);

  const variantId = row.id as VariantId;
  const title = combinationLabel(product.options, row.combination) || t("numberedVariant", { count: 1 });
  const inactive = row.status === "inactive";
  const working = busy !== null;
  const tiersChanged = !sameTiers(tiers, row.original.volumePrices);
  const differs = !sameForm(form, formOf(row.original)) || tiersChanged;
  const rowError = editor.errors.rows[row.ref];
  const tierMark = tierMarkOf(rowError, row, form, tiers, (amount) => moneyText(amount, editor.currency, i18n.language), t);
  const edit = (field: keyof VariantForm, value: string) => {
    onChange({ ...form, [field]: value });
    setFieldErrors((current) => ({ ...current, [field]: undefined }));
    if (field === "salePrice") setTiersReview(false);
  };
  // The review mark stays while the seller only looks at the tiers; new ones confirmed with Listo clear it.
  useEffect(() => {
    if (!tiersReview) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the mark follows the tiers the volume prices screen confirmed.
    setTiersReview(false);
    setFieldErrors((current) => ({ ...current, salePrice: undefined }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiers]);
  const typedErrors = checkVariantForm(form, "invalid", t).errors;
  const priceBlocked = !!(typedErrors.salePrice || typedErrors.purchasePrice);
  const shownErrors: FieldErrors = {
    ...fieldErrors,
    salePrice: fieldErrors.salePrice ?? tierMark.salePrice,
    ...(left.salePrice && typedErrors.salePrice ? { salePrice: typedErrors.salePrice } : {}),
    ...(left.purchasePrice && typedErrors.purchasePrice ? { purchasePrice: typedErrors.purchasePrice } : {}),
  };
  const confirmed = notice !== null && !notice.error && !differs;

  const deleteReason = row.hasOrders ? t("deleteBlockedOrders")
    : row.original.stock > 0 ? t("deleteBlockedStock", { count: row.original.stock })
      : product.variants.length === 1 ? t("deleteBlockedLast") : null;
  const lostValues = product.options.flatMap((option, position) => {
    const valueId = product.variants.find((candidate) => candidate.id === row.id)?.combination[position]?.valueId;
    const shared = product.variants.some((other) => other.id !== row.id && other.combination[position]?.valueId === valueId);
    const value = option.values.find((candidate) => candidate.id === valueId);
    return shared || !value ? [] : [t("lostValueNotice", { value: value.name, option: option.name })];
  });

  /** Runs one request after the connection check. A lost answer is never shown as success. */
  const run = async (kind: Exclude<Busy, null>, request: () => Promise<Result<Product, VariantActionError>>,
    messages: Readonly<{ offline: string; uncertain: string }>, handle: (error: VariantActionError) => boolean, done: (next: Product) => void) => {
    if (acting.current) return;
    acting.current = true;
    setNotice(null);
    if (!await isOnline()) { acting.current = false; setNotice({ text: messages.offline, error: true }); return; }
    setBusy(kind); onBusy(true);
    const result = await request().finally(() => { acting.current = false; setBusy(null); onBusy(false); });
    if (result.success) { done(result.data); return; }
    const code = result.error.code;
    if (code === "PRODUCT_NOT_FOUND" || code === "VARIANT_NOT_FOUND") { setGone(true); return; }
    if (code === "WAREHOUSE_NOT_ALLOWED" || code === "WAREHOUSE_REQUIRED") {
      onWarehouseRefused();
      setNotice({ text: t(code === "WAREHOUSE_NOT_ALLOWED" ? "stockWarehouseLost" : "stockWarehouseChoose"), error: true });
      return;
    }
    if (handle(result.error)) return;
    setNotice({ text: [...uncertainCodes, "INVALID_RESPONSE"].includes(code) ? messages.uncertain : t("variantActionError"), error: true });
  };

  const save = () => {
    const { patch, errors } = patchOf(form, row.original, tiers, t);
    const sale = checkVariantForm(form, "invalid", t).values.salePrice;
    const conflict = sale === null || errors.salePrice ? null : salePriceConflict(sale, tiers);
    if (conflict) errors.salePrice = saleConflictText(conflict, (amount) => moneyText(amount, editor.currency, i18n.language), t);
    setTiersReview(conflict !== null);
    if (Object.keys(errors).length) { setFieldErrors(errors); return; }
    // «Todos los almacenes» is a sum: a count is written only once its warehouse is chosen.
    if (stockField?.readOnly && patch.stock !== undefined) { setNotice({ text: t("stockWarehouseChoose"), error: true }); return; }
    setFieldErrors({});
    void run("save", () => variants.updateVariant(product.id, variantId, { ...patch, ...(warehouse ? { warehouseId: warehouse.id } : {}) }),
      { offline: t("variantSaveOffline"), uncertain: t("variantSaveUncertain") },
      (error) => {
        if (!["VALIDATION_ERROR", "INVALID_INPUT", "DUPLICATE_SKU"].includes(error.code)) return false;
        const all = error.issues ?? [];
        const refused = refusedPricing(all, (amount) => moneyText(amount, editor.currency, i18n.language), t);
        const rest = all.filter((issue) => !isPricingIssue(issue));
        const mapped = all.length > 0 && rest.length === 0 ? [] : variantIssueText({ ...error, issues: rest }, t);
        const next: FieldErrors = {};
        for (const issue of refused) { if (issue.field) next[issue.field] = issue.text; else setNotice({ text: issue.text, error: true }); }
        for (const issue of mapped) if (issue.kind === "field") next[issue.field] = issue.text;
        setFieldErrors(next);
        setTiersReview(refused.length > 0);
        const top = mapped.find((issue) => issue.kind === "form");
        if (top) setNotice({ text: top.text, error: true });
        return true;
      },
      (next) => { editor.adoptVariant(patch.stock === undefined ? keepCounts(next) : next, row.id); setFieldErrors({}); onSaved(); setNotice({ text: t("variantSaved"), error: false }); });
  };

  /** What writes no stock answers the units of every warehouse: the screen keeps the ones of the chosen one. */
  const keepCounts = (answered: Product) => warehouse === null ? answered
    : withProductStock(answered, (id, current) => product.variants.find((variant) => variant.id === id)?.stock ?? current);
  const changeStatus = (status: "active" | "inactive") => {
    const verb = status === "inactive" ? t("deactivateVerb") : t("activateVerb");
    void run(status === "inactive" ? "deactivate" : "activate", () => variants.changeStatus(product.id, variantId, status),
      { offline: t("variantActionOffline", { action: verb }), uncertain: t("variantActionUncertain") }, () => false,
      (next) => { editor.adoptVariant(keepCounts(next), row.id); setNotice({ text: status === "inactive" ? t("variantDeactivated") : t("variantActivated"), error: false }); });
  };
  const confirmDeactivate = () => {
    const last = product.variants.filter((other) => other.status === "active").length === 1 && !inactive;
    showConfirmation({
      title: t("deactivateTitle", { name: title }),
      description: [t("deactivateBody"), row.original.stock > 0 ? t("deactivateStock", { count: row.original.stock }) : null, last ? t("deactivateLast") : null].filter(Boolean).join(" "),
      confirmLabel: t("deactivateConfirm"), cancelLabel: t("cancel"), destructive: false, onConfirm: () => changeStatus("inactive"),
    });
  };
  const remove = () => void run("delete", () => variants.deleteVariant(product.id, variantId),
    { offline: t("variantActionOffline", { action: t("deleteVerb") }), uncertain: t("variantActionUncertain") },
    (error) => {
      if (error.code === "VARIANT_HAS_ORDERS") { setBlockedDelete(t("deleteRejectedOrders")); return true; }
      if (error.code === "VARIANT_HAS_STOCK") { setBlockedDelete(error.where ? heldText(t, error.where) : t("deleteRejectedStock")); return true; }
      if (error.code === "LAST_VARIANT") { setBlockedDelete(t("deleteBlockedLast")); return true; }
      return false;
    },
    (next) => { editor.removeVariant(keepCounts(next), row.id); onDeleted(); });
  const confirmDelete = () => showConfirmation({
    title: t("deleteTitle", { name: title }), description: [t("deleteBody"), ...lostValues].join(" "),
    confirmLabel: t("deleteVariant"), cancelLabel: t("keepVariant"), destructive: true, onConfirm: remove,
  });

  const printVariant = (id: VariantId, copies: CopyCount) => { startPrint(product, id, copies); setPrinting(false); };
  const reason = blockedDelete ?? deleteReason ?? (pendingEdits ? t("deleteNeedsSavedProduct") : null);

  if (gone) return <View style={styles.editor}>
    <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("variantGone")}</ThemedText>
    <Button variant="secondary" onPress={onReload}>{t("reloadProduct")}</Button>
  </View>;

  return <View style={[styles.editor, { borderTopColor: theme.border }]}>
    {inactive ? <View style={[styles.notice, { backgroundColor: theme.warningSurface }]}><ThemedText type="small" style={{ color: theme.warning }}>{t("variantInactiveNotice")}</ThemedText></View> : null}
    {rowError && !tierMark.marked ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{rowError}</ThemedText> : null}
    {notice ? notice.error
      ? <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: theme.error }}>{notice.text}</ThemedText>
      : confirmed ? <InlineNotice tone="success">{notice.text}</InlineNotice> : null : null}
    <VariantFields form={form} errors={shownErrors} working={working} firstField={firstField} onEdit={edit} tiers={tiers} onOpenTiers={onOpenTiers} tiersReview={tiersReview || tierMark.salePrice !== undefined} onLeave={(field) => setLeft((current) => ({ ...current, [field]: true }))} stockField={stockField} stockHelp={stockField?.help(row.id)} stockLink={<StockMovementsLink variantId={row.id} disabled={working} />} />
    <Button onPress={save} disabled={working || !differs || priceBlocked}>{busy === "save" ? t("variantSaving") : t("saveVariant")}</Button>
    <Button variant="secondary" onPress={onCancel} disabled={working}>{confirmed ? t("closeVariantEditor") : t("cancel")}</Button>
    <View style={styles.qr}>
      <VariantQr value={product.variants.find((candidate) => candidate.id === row.id)?.qrCode ?? row.id} label={t("variantQrHeading")} />
      <View style={styles.qrText}>
        <ThemedText type="small" themeColor="textSecondary">{t("variantQrHelp")}</ThemedText>
        <Button variant="secondary" onPress={() => setPrinting(true)} disabled={working}>{t("printLabel")}</Button>
      </View>
    </View>
    {inactive
      ? <Button variant="secondary" onPress={() => changeStatus("active")} disabled={working}>{busy === "activate" ? t("activatingVariant") : t("activateVariant")}</Button>
      : <Button variant="secondary" onPress={confirmDeactivate} disabled={working}>{busy === "deactivate" ? t("deactivatingVariant") : t("deactivateVariant")}</Button>}
    {reason ? <ThemedText type="small" themeColor="textSecondary" style={styles.reason}>{reason}</ThemedText>
      : <Button variant="destructive" onPress={confirmDelete} disabled={working}>{busy === "delete" ? t("deletingVariant") : t("deleteVariant")}</Button>}
    {printing ? <ProductPrintSheet visible product={product} initialVariantId={variantId} unsavedChanges={typed || pendingEdits} onClose={() => setPrinting(false)} onPrint={printVariant} /> : null}
  </View>;
}

type FieldsProps = Readonly<{
  form: VariantForm; errors: FieldErrors; working: boolean; firstField: RefObject<View | null>; onEdit: (field: keyof VariantForm, value: string) => void;
  tiers: readonly EditorTier[]; onOpenTiers: () => void; tiersReview?: boolean;
  /** The seller left a price field. */
  onLeave?: (field: "salePrice" | "purchasePrice") => void;
  /** Only a saved variant has movements, so «Nueva» rows pass nothing. */
  stockLink?: ReactNode;
  stockField: StockField | undefined;
  stockHelp: string | undefined;
}>;

/** The four fields of a variant row, the same in a saved row and a «Nueva» one. */
function VariantFields({ form, errors, working, firstField, onEdit, tiers, onOpenTiers, tiersReview = false, onLeave, stockLink, stockField, stockHelp }: FieldsProps) {
  const { t } = useTranslation();
  const stockLabel = stockField?.label ?? t("stock");
  const stockLocked = working || stockField?.readOnly === true;
  return <>
    <Field required invalid={!!errors.salePrice} disabled={working}>
      <FieldLabel>{t("salePrice")}</FieldLabel>
      <View ref={firstField} accessible={false}><Input value={form.salePrice} onChangeText={(value) => onEdit("salePrice", value)} onBlur={() => onLeave?.("salePrice")} keyboardType="decimal-pad" placeholder="0.00" accessibilityLabel={t("salePrice")} /></View>
      {errors.salePrice ? <FieldError>{errors.salePrice}</FieldError> : null}
      <VolumePricesLink count={tiers.length} review={tiersReview} disabled={working} onPress={onOpenTiers} />
    </Field>
    <Field invalid={!!errors.purchasePrice} disabled={working}>
      <FieldLabel>{t("purchasePrice")}</FieldLabel>
      <Input value={form.purchasePrice} onChangeText={(value) => onEdit("purchasePrice", value)} onBlur={() => onLeave?.("purchasePrice")} keyboardType="decimal-pad" placeholder="0.00" accessibilityLabel={t("purchasePrice")} />
      {errors.purchasePrice ? <FieldError>{errors.purchasePrice}</FieldError> : null}
    </Field>
    <Field invalid={!!errors.stock} disabled={stockLocked}>
      <FieldLabel>{stockLabel}</FieldLabel>
      <QuantityStepper value={form.stock} onChange={(value) => onEdit("stock", value)} disabled={stockLocked} accessibilityLabel={stockLabel} decreaseLabel={t("decreaseStock")} increaseLabel={t("increaseStock")} />
      {errors.stock ? <FieldError>{errors.stock}</FieldError> : null}
      {stockHelp ? <FieldDescription>{stockHelp}</FieldDescription> : null}
      {stockLink}
    </Field>
    <Field invalid={!!errors.sku} disabled={working}>
      <FieldLabel>SKU</FieldLabel>
      <Input value={form.sku} onChangeText={(value) => onEdit("sku", value)} maxLength={100} placeholder={t("optional")} accessibilityLabel={t("optionalSku")} autoCapitalize="characters" />
      {errors.sku ? <FieldError>{errors.sku}</FieldError> : null}
    </Field>
  </>;
}

type NewProps = Readonly<{
  row: EditorRow;
  form: VariantForm;
  onChange: (form: VariantForm) => void;
  tiers: readonly EditorTier[];
  onOpenTiers: () => void;
  onApply: (values: Readonly<{ salePrice: number; purchasePrice: number | null; stock: number; sku: string | null; volumePrices: readonly EditorTier[] }>) => void;
  onCancel: () => void;
  onRemove: () => void;
  stockField: StockField | undefined;
}>;

/** The expanded «Nueva» row: nothing is sent; Aplicar writes the values into the pending product edits. */
export function NewVariantEditor({ row, form, onChange, tiers, onOpenTiers, onApply, onCancel, onRemove, stockField }: NewProps) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const editor = useProductEditor();
  const [errors, setErrors] = useState<FieldErrors>({});
  const [tiersReview, setTiersReview] = useState(false);
  const firstField = useRef<View>(null);
  useEffect(() => { announceFocus(firstField.current); }, []);
  const rowError = editor.errors.rows[row.ref];
  const tierMark = tierMarkOf(rowError, row, form, tiers, (amount) => moneyText(amount, editor.currency, i18n.language), t);
  const edit = (field: keyof VariantForm, value: string) => {
    onChange({ ...form, [field]: value });
    setErrors((current) => ({ ...current, [field]: undefined }));
    if (field === "salePrice") setTiersReview(false);
  };
  useEffect(() => {
    if (!tiersReview) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the mark follows the tiers the volume prices screen confirmed.
    setTiersReview(false);
    setErrors((current) => ({ ...current, salePrice: undefined }));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiers]);
  const apply = () => {
    const { values, errors: found } = checkVariantForm(form, "zero", t);
    const conflict = values.salePrice === null || found.salePrice ? null : salePriceConflict(values.salePrice, tiers);
    if (conflict) found.salePrice = saleConflictText(conflict, (amount) => moneyText(amount, editor.currency, i18n.language), t);
    setTiersReview(conflict !== null);
    if (Object.keys(found).length || values.salePrice === null || values.stock === null) { setErrors(found); return; }
    onApply({ salePrice: values.salePrice, purchasePrice: values.purchasePrice, stock: values.stock, sku: values.sku, volumePrices: tiers });
  };
  return <View style={[styles.editor, { borderTopColor: theme.border }]}>
    {rowError && !tierMark.marked ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{rowError}</ThemedText> : null}
    <VariantFields form={form} errors={{ ...errors, salePrice: errors.salePrice ?? tierMark.salePrice }} working={false} firstField={firstField} onEdit={edit} tiers={tiers} onOpenTiers={onOpenTiers} tiersReview={tiersReview || tierMark.salePrice !== undefined} stockField={stockField} stockHelp={stockField?.help(null)} />
    <ThemedText type="small" themeColor="textSecondary">{t("qrCreatedOnSave")}</ThemedText>
    <Button onPress={apply}>{t("apply")}</Button>
    <Button variant="secondary" onPress={onCancel}>{t("cancel")}</Button>
    <Button variant="destructive" onPress={onRemove}>{t("removeVariant")}</Button>
  </View>;
}

const styles = StyleSheet.create({
  editor: { gap: tokens.spacing["3"], paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["3"] },
  notice: { borderRadius: tokens.radius.control, padding: tokens.spacing["3"] },
  qr: { flexDirection: "row", gap: tokens.spacing["4"], alignItems: "flex-start" },
  qrText: { flex: 1, minWidth: 0, gap: tokens.spacing["3"] },
  reason: { textAlign: "center" },
});
