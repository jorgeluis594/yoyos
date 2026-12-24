/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet } from "react-native";
import { SymbolView } from "expo-symbols";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { removalOf, orderedRows, setRow } from "@shared/product-variants";
import { categoriesChanged, chipsOf, type CategoryChip } from "@shared/product-categories";
import { ScreenState } from "@/components/ui/screen-state";
import { Button } from "@mobile/components/ui/button";
import { ThemedView } from "@/components/themed-view";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useTheme } from "@mobile/hooks/use-theme";
import { products } from "@mobile/features/products/composition";
import { useAccess } from "@/features/users/presentation/access-provider";
import type { Product, ProductId, VariantId } from "../domain/product";
import { editorDraftOf, withProductStock } from "../domain/product-editor";
import { StockByWarehouse } from "./stock-by-warehouse";
import { useStockPlaces } from "./use-stock-places";
import { unitsIn, useWarehouseStock } from "./use-warehouse-stock";
import { WarehouseField } from "./warehouse-field";
import { formEdges, ProductForm } from "./product-form";
import { InlineNotice } from "./inline-notice";
import { ProductTopBar } from "@mobile/features/products/presentation/product-top-bar";
import { ProductPrintSheet } from "@mobile/features/products/presentation/product-print-sheet";
import type { CopyCount } from "@mobile/features/printing/composition";
import type { ProductFormField, ProductFormValues } from "./product-form";
import { baseOf, isVolumeRefusal, productErrors, rowErrors, uncertainCodes, validateProductForm, valuesForProduct, volumeConflictErrors } from "./product-form-state";
import { chosenPhotoRefused, editorErrorsOf, errorSummary, rowErrorCount } from "./product-editor-messages";
import { noEditorErrors, useProductEditor } from "./product-editor-state";
import { isOnline } from "./is-online";
import { productPath } from "./product-routes";
import { useProductNavigationGuard } from "./use-product-navigation-guard";
import { useProductDraft } from "./draft-guard";
import { messageTarget } from "./use-photo-field";
import { useCategorySource } from "./use-category-source";
import { photoFormError, photoSaveBlocker, rejectedPhotoIndexes } from "./photo-save-errors";
import { usePrint } from "@mobile/features/printing/presentation/print-provider";
import { productPrintWork } from "./product-print-work";
import translations from '@mobile/i18n';
import tokens from "../../../../../../docs/design-tokens.json";

export default function ProductManagementScreen() {
  const { productId, created } = useLocalSearchParams<{ productId: string; created?: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const theme = useTheme();
  const { state } = useAccess();
  const { startAttempt } = usePrint();
  const editor = useProductEditor();
  const places = useStockPlaces();
  const placesKnown = places.status !== "loading";
  /** The warehouse picked on this screen; until then the main branch's. */
  const chosen = useRef<string | null>(null);
  const targetWarehouse = () => places.enabled ? chosen.current ?? places.mainWarehouseId : null;
  const [product, setProduct] = useState<Product | null>(null);
  const [values, setValues] = useState<ProductFormValues | null>(null);
  const [chips, setChips] = useState<readonly CategoryChip[]>([]);
  const categorySource = useCategorySource(products.loadCategories);
  const [errors, setErrors] = useState<Partial<Record<ProductFormField, string>>>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const photos = editor.photos.general;
  const { setOnAction } = editor.photos;
  useEffect(() => { setOnAction(() => setErrors((current) => ({ ...current, form: undefined }))); return () => setOnAction(undefined); }, [setOnAction]);
  const [uncertain, setUncertain] = useState(false);
  const [changed, setChanged] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [printing, setPrinting] = useState(false);
  /** The save that just succeeded, or the creation that opened this screen; it goes away with the next edit. */
  const [saved, setSaved] = useState<{ catalogEmptied: boolean } | null>(created === "1" ? { catalogEmptied: false } : null);
  const { discardVersion } = useProductDraft();
  const discardVersionRef = useRef(discardVersion);
  const requestKey = `${productId}:${reloadKey}`;
  const loading = loadedKey !== requestKey;
  const original = product ? valuesForProduct(product) : null;
  const draft = editor.draft;
  const simple = !!product && product.options.length === 0;
  const dirty = !!product && !!values && !!original && (
    values.name !== original.name || values.description !== original.description || values.hidden !== original.hidden ||
    (simple && (draft?.options.length ?? 0) === 0 && (values.sku !== original.sku || values.salePrice !== original.salePrice || values.purchasePrice !== original.purchasePrice)) ||
    categoriesChanged(product.categories, chips) || photos.unsaved || editor.dirty
  );
  const setDirty = useProductNavigationGuard(dirty);
  const byWarehouse = useWarehouseStock(places.enabled && product ? product.id : null, editor.stockRevision);
  // A count typed for one warehouse cannot be shown as another's: it is saved or discarded first.
  const unsavedCounts = !!draft && (draft.rows.some((row) => row.id !== null && row.original !== null && row.stock !== row.original.stock)
    || (simple && draft.options.length === 0 && !!values && !!original && values.stock !== original.stock));

  // The first edit after a save ends its confirmation for good; going clean again (typing back, discarding) does not bring it back.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the notice follows the form turning dirty.
    if (dirty) setSaved(null);
  }, [dirty]);

  useEffect(() => {
    if (discardVersionRef.current === discardVersion) return;
    discardVersionRef.current = discardVersion;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- discard is an explicit user event from the global navigation guard.
    if (product) { setValues(valuesForProduct(product)); setChips(chipsOf(product.categories)); editor.reset(editorDraftOf(product), product.currency); }
    editor.photos.reset(product?.photos ?? []);
    setErrors({});
    setChanged(false);
    setSaved(null);
  }, [discardVersion, product, editor]);

  // A saved variant's action answers the refreshed detail; the product screen takes it for its structure version and saved values, and keeps the pending edits.
  const published = editor.detail;
  useEffect(() => {
    if (!published || published.id !== productId || !product || published === product) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the variants screen publishes outside this component's render.
    setProduct(published);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [published]);

  // «Recargar producto» of the variants screen: the pending edits are dropped by the reload, as in the product screen's own.
  const reloadRequests = useRef(editor.reloadRequests);
  useEffect(() => {
    if (reloadRequests.current === editor.reloadRequests) return;
    reloadRequests.current = editor.reloadRequests;
    setSaved(null);
    setReloadKey((value) => value + 1);
  }, [editor.reloadRequests]);

  useEffect(() => {
    // The counts on screen are of one warehouse: it is known before they are read.
    if (!placesKnown) return;
    let active = true;
    const warehouseId = targetWarehouse();
    void products.loadProduct(productId as ProductId, warehouseId ?? undefined).then((result) => {
      if (!active) return;
      setLoadedKey(requestKey);
      if (!result.success) {
        setLoadError(result.error.code === "PRODUCT_NOT_FOUND" ? translations.t('productNotFound') : translations.t('loadProductError'));
        return;
      }
      setLoadError(null);
      editor.setWarehouseId(warehouseId);
      setProduct(result.data);
      editor.publish(result.data);
      setValues(valuesForProduct(result.data));
      setChips(chipsOf(result.data.categories));
      editor.reset(editorDraftOf(result.data), result.data.currency);
      editor.photos.reset(result.data.photos);
    });
    return () => { active = false; };
  // The editor session restarts with each load; its identity changes with its own state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId, reloadKey, requestKey, placesKnown]);

  // Branches learnt after the counts were read: read them again as one warehouse's.
  useEffect(() => {
    if (!places.enabled || loading || editor.warehouseId !== null || dirty || places.mainWarehouseId === null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the places arrive from outside this screen.
    setReloadKey((value) => value + 1);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places.enabled]);

  // The review marks stay while the seller only looks at the tiers; confirming new ones with Listo is what clears them.
  const rowTiers = editor.draft?.rows[0]?.volumePrices;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the marks follow the tiers the volume prices screen confirmed.
    setErrors((current) => current.volumePrices ? { ...current, volumePrices: undefined, salePrice: undefined } : current);
  }, [rowTiers]);

  if (state.status !== "ready") return null;
  // The form opens above the tabs; going back returns to wherever it was opened from.
  const close = () => router.canGoBack() ? router.back() : router.replace("/products");
  if (loading) return <ThemedView style={styles.page}><SafeAreaView style={styles.safe}>
    <ProductTopBar title={t('editProduct')} onClose={close} />
    <ScreenState status="loading" title={t('loadingProduct')} />
  </SafeAreaView></ThemedView>;
  if (loadError || !product || !values || !draft) return <ThemedView style={styles.page}><SafeAreaView style={styles.safe}>
    <ProductTopBar title={t('editProduct')} onClose={close} />
    <ScreenState status="error" title={loadError ?? t('productNotFound')} onRetry={() => { setLoadError(null); setReloadKey((value) => value + 1); }} />
  </SafeAreaView></ThemedView>;

  const setHidden = (hidden: boolean) => setValues((current) => current ? { ...current, hidden } : current);
  const setValue = (field: Exclude<keyof ProductFormValues, "hidden">, value: string) => {
    setValues((current) => current ? { ...current, [field]: value } : current);
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined, ...(field === "salePrice" ? { volumePrices: undefined } : {}) }));
  };
  const setCategories = (next: readonly CategoryChip[]) => {
    setChips(next);
    setErrors((current) => ({ ...current, categories: undefined }));
  };
  const lone = () => orderedRows(draft).find((row) => removalOf(draft, row) === null);
  /** A product without options edits its one variant in the form: the draft takes those values before options or a save use it. */
  const withFormVariant = () => {
    // Once options exist the form's SKU and prices are hidden, so they must not overwrite what was edited on the variants.
    const row = simple && draft.options.length === 0 ? draft.rows[0] : undefined;
    if (!row) return draft;
    return setRow(draft, row.ref, {
      sku: values.sku.trim() || null, salePrice: baseOf(values).salePrice, purchasePrice: baseOf(values).purchasePrice, stock: baseOf(values).stock,
    });
  };
  const openEditor = (route: "options" | "variants") => {
    if (simple && route === "options") editor.setDraft(withFormVariant());
    router.push({ pathname: productPath(product.id, route), params: { productId: product.id } });
  };
  const loneTiers = simple && draft.options.length === 0 ? draft.rows[0]?.volumePrices ?? [] : [];
  const openVolumePrices = () => {
    const row = draft.rows[0];
    if (!row) return;
    router.push({ pathname: productPath(product.id, "volume-prices"), params: { productId: product.id, target: row.ref, salePrice: values.salePrice } });
  };
  const save = async () => {
    const invalid = validateProductForm(values, simple && draft.options.length === 0);
    if (Object.keys(invalid).length) { setErrors(invalid); return; }
    const conflicts = simple && draft.options.length === 0 ? volumeConflictErrors(values, loneTiers, product.currency) : {};
    if (Object.keys(conflicts).length) { setErrors(conflicts); return; }
    if (saving) return;
    const blocker = photoSaveBlocker(photos);
    if (blocker) { setErrors({ form: blocker }); return; }
    photos.reject([]);
    const next = withFormVariant();
    const rows = draft.options.length > 0 ? rowErrors(next, product.currency) : {};
    if (draft.options.length > 0 && !lone()) { setErrors({ form: t('noVariantsToSave') }); return; }
    if (Object.keys(rows).length) {
      editor.setErrors({ ...noEditorErrors, rows });
      setErrors({ form: t('reviewMarkedVariants', { count: Object.keys(rows).length }) });
      return;
    }
    setSaving(true);
    if (!await isOnline()) {
      setSaving(false);
      setErrors({ form: t('saveProductError') });
      return;
    }
    const result = await products.saveProduct({ warehouseId: editor.warehouseId ?? undefined, current: product, name: values.name, description: values.description || null, photos: photos.toSave(), hidden: values.hidden, categories: chips, draft: next });
    setSaving(false);
    if (!result.success) {
      if (result.error.code === "PRODUCT_NOT_FOUND") { setProduct(null); setValues(null); setLoadError(t('productNotFound')); return; }
      const mapped = editorErrorsOf(result.error, next, product.currency);
      editor.setErrors(mapped);
      if (result.error.code === "WAREHOUSE_NOT_ALLOWED" || result.error.code === "WAREHOUSE_REQUIRED") void places.refresh();
      const summary = errorSummary(mapped);
      const isUncertain = uncertainCodes.includes(result.error.code);
      const photoError = photoFormError(result.error, rejectedPhotoIndexes(result.error));
      photos.reject(rejectedPhotoIndexes(result.error));
      if (photoError) photos.reveal(messageTarget);
      const volume = draft.options.length === 0 && isVolumeRefusal(result.error);
      setErrors(photoError ? { form: photoError } : volume ? productErrors(result.error, false, product.currency) : summary ? { form: summary } : isUncertain ? { form: t('saveUncertain') } : productErrors(result.error, draft.options.length > 0, product.currency));
      setUncertain(isUncertain);
      setChanged(result.error.code === "PRODUCT_CHANGED" || chosenPhotoRefused(result.error));
      return;
    }
    // The response is the saved detail: the screen takes it as is, with no follow-up read.
    const saved = result.data.product;
    setProduct(saved);
    editor.publish(saved);
    setValues(valuesForProduct(saved));
    // The stored names: a typed «polos» that matched «Polos» shows «Polos»; the list reloads so a created category appears in the sheet.
    setChips(chipsOf(saved.categories));
    categorySource.reload();
    editor.reset(editorDraftOf(saved), saved.currency);
    editor.photos.reset(saved.photos);
    setErrors({});
    setUncertain(false);
    setChanged(false);
    setDirty(false);
    setSaved({ catalogEmptied: result.data.catalogEmptied });
  };
  const reload = () => {
    const run = async () => {
      const warehouseId = targetWarehouse();
      const result = await products.loadProduct(product.id, warehouseId ?? undefined);
      if (!result.success) {
        if (result.error.code === "PRODUCT_NOT_FOUND") { setProduct(null); setValues(null); setLoadError(t('productNotFound')); }
        else setErrors({ form: t('checkProductError') });
        return;
      }
      editor.setWarehouseId(warehouseId);
      setProduct(result.data);
      editor.publish(result.data);
      setValues(valuesForProduct(result.data));
      setChips(chipsOf(result.data.categories));
      editor.reset(editorDraftOf(result.data), result.data.currency);
      editor.photos.reset(result.data.photos);
      setErrors({});
      setUncertain(false);
      setChanged(false);
      setDirty(false);
      setSaved(null);
    };
    if (!dirty) { void run(); return; }
    showConfirmation({ title: t('discardChanges'), description: t('discardDescription'), confirmLabel: t('discard'), cancelLabel: t('keepEditing'), destructive: true, onConfirm: () => void run() });
  };
  const printVariant = (variantId: VariantId, copies: CopyCount) => {
    startAttempt(productPrintWork({ kind: "saved-product", product, variantId }, copies));
    setPrinting(false);
  };

  /** The saved counts shown become those of the warehouse chosen; nothing else typed changes. */
  const chooseWarehouse = (next: string) => {
    const data = byWarehouse.data;
    if (!data) return;
    const stockOf = (variantId: string) => unitsIn(data, variantId, next);
    chosen.current = next;
    editor.setWarehouseId(next);
    editor.recount(stockOf);
    setProduct(withProductStock(product, stockOf));
    const single = simple ? product.variants[0] : undefined;
    if (single) setValues((current) => current ? { ...current, stock: String(stockOf(single.id)) } : current);
  };
  const single = simple && draft.options.length === 0 ? product.variants[0] : undefined;

  return <ThemedView style={styles.page}><SafeAreaView edges={formEdges} style={styles.safe}>
    <ProductForm
      title={t('editProduct')}
      headerAction={product.variants.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={t('printLabel')}
        accessibilityState={{ disabled: saving || uncertain }} disabled={saving || uncertain}
        onPress={() => setPrinting(true)} style={({ pressed }) => [styles.printAction, { backgroundColor: pressed ? theme.accent : "transparent", opacity: saving || uncertain ? 0.5 : 1 }]}>
        <SymbolView name={{ ios: "printer", android: "print" }} size={24} tintColor={theme.text} />
      </Pressable> : undefined}
      notice={saved && !dirty ? <>
        <InlineNotice tone="success">{t('productSaved')}</InlineNotice>
        {saved.catalogEmptied ? <InlineNotice tone="warning">{t('catalogEmptiedNotice')}</InlineNotice> : null}
      </> : undefined}
      values={values}
      setValue={setValue}
      setHidden={setHidden}
      currency={product.currency}
      current={product}
      draft={draft}
      errorCount={rowErrorCount(editor.errors)}
      photos={photos}
      categories={chips}
      setCategories={setCategories}
      categorySource={categorySource}
      errors={errors}
      disabled={saving || uncertain}
      onSave={() => void save()}
      onClose={close}
      onReviewCatalog={() => { setDirty(false); router.replace("/products"); }}
      onReload={reload}
      onEditOptions={() => openEditor("options")}
      onOpenVariants={() => openEditor("variants")}
      volumeCount={loneTiers.length}
      onOpenVolumePrices={openVolumePrices}
      warehouseField={places.enabled && editor.warehouseId !== null ? <>
        <WarehouseField warehouses={places.warehouses} value={editor.warehouseId} onChange={chooseWarehouse}
          disabled={saving || uncertain || unsavedCounts || !byWarehouse.data} help={unsavedCounts ? t('stockWarehouseSaveFirst') : undefined} />
        {/* A product with options shows its figures on each variant; here only why the warehouse cannot be changed. */}
        {!single && byWarehouse.failed ? <Button variant="secondary" onPress={byWarehouse.retry}>{`${t('stockByWarehouseError')} ${t('stockRetry')}`}</Button> : null}
      </> : undefined}
      stockByWarehouse={places.enabled && single ? <StockByWarehouse stock={byWarehouse} variantId={single.id} /> : undefined}
      saving={saving}
      uncertain={uncertain}
      changed={changed}
    />
    {printing ? <ProductPrintSheet visible product={product} unsavedChanges={dirty} onClose={() => setPrinting(false)} onPrint={printVariant} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 }, safe: { flex: 1 },
  printAction: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
});
