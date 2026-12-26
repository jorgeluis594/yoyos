import { useEffect, useRef, useState } from "react";
import { StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import * as Crypto from "expo-crypto";
import { countryCurrencies } from "@shared/country";
import { createDraft } from "@shared/product-variants";
import type { CategoryChip } from "@shared/product-categories";
import { SafeAreaView } from "react-native-safe-area-context";
import { ThemedView } from "@/components/themed-view";
import { products } from "@mobile/features/products/composition";
import { useAccess } from "@/features/users/presentation/access-provider";
import type { ProductId } from "../domain/product";
import { formEdges, ProductForm } from "./product-form";
import type { ProductFormField, ProductFormValues } from "./product-form";
import { baseOf, emptyProductForm, isVolumeRefusal, productErrors, rowErrors, uncertainCodes, validateProductForm, volumeConflictErrors } from "./product-form-state";
import { editorErrorsOf, errorSummary, rowErrorCount } from "./product-editor-messages";
import { editorSummary } from "./product-editor-summary";
import { noEditorErrors, useProductEditor } from "./product-editor-state";
import { isOnline } from "@mobile/shared/infrastructure/is-online";
import { productPath, volumePricesHref } from "./product-routes";
import { useProductNavigationGuard } from "./use-product-navigation-guard";
import { useProductDraft } from "./draft-guard";
import { messageTarget } from "./use-photo-field";
import { useCategorySource } from "./use-category-source";
import { useStockScope } from "./use-stock-scope";
import { WarehousePicker } from "./warehouse-picker";
import { photoFormError, photoSaveBlocker, rejectedPhotoIndexes } from "./photo-save-errors";

const emptyDraft = () => createDraft(baseOf(emptyProductForm));

export default function CreateProductScreen() {
  const router = useRouter();
  const { t } = useTranslation();
  const { state } = useAccess();
  const currency = state.status === "ready" ? countryCurrencies[state.company.country] : null;
  const [values, setValues] = useState<ProductFormValues>(emptyProductForm);
  const [errors, setErrors] = useState<Partial<Record<ProductFormField, string>>>({});
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const productId = useRef<ProductId | null>(null);
  const editor = useProductEditor();
  const scope = useStockScope();
  const { warehouse: pinned, setWarehouse } = editor;
  const { warehouse } = scope;
  const photos = editor.photos.general;
  const { setOnAction } = editor.photos;
  useEffect(() => { setOnAction(() => setErrors((current) => ({ ...current, form: undefined }))); return () => setOnAction(undefined); }, [setOnAction]);
  const [chips, setChips] = useState<readonly CategoryChip[]>([]);
  const categorySource = useCategorySource(products.loadCategories);
  const [started, setStarted] = useState(false);
  const { discardVersion } = useProductDraft();
  const setDirty = useProductNavigationGuard(
    values.name !== emptyProductForm.name || values.description !== emptyProductForm.description || values.sku !== emptyProductForm.sku ||
    values.salePrice !== emptyProductForm.salePrice || values.purchasePrice !== emptyProductForm.purchasePrice || values.stock !== emptyProductForm.stock || values.hidden !== emptyProductForm.hidden || chips.length > 0 || photos.unsaved || editor.dirty,
  );
  const discardVersionRef = useRef(discardVersion);
  useEffect(() => {
    if (!currency) return;
    editor.setWarehouse(null);
    editor.reset(emptyDraft(), currency);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the editor session starts once, when the screen opens with its currency.
    setStarted(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currency]);
  // The warehouse shown stays chosen even if its access is lost: the initial stock typed for it goes to another only when the person chooses it.
  useEffect(() => { if (pinned === null && warehouse !== null) setWarehouse(warehouse); }, [pinned, warehouse, setWarehouse]);
  useEffect(() => {
    if (discardVersionRef.current === discardVersion) return;
    discardVersionRef.current = discardVersion;
    setValues(emptyProductForm);
    setChips([]);
    editor.photos.reset([]);
    setErrors({});
    setConflict(false);
    productId.current = null;
    editor.setWarehouse(null);
    if (currency) editor.reset(emptyDraft(), currency);
  }, [discardVersion, editor, currency]);

  // The review marks stay while the seller only looks at the tiers; confirming new ones with Listo is what clears them.
  const baseTiers = editor.draft?.base.volumePrices;
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the marks follow the tiers the volume prices screen confirmed.
    setErrors((current) => current.volumePrices ? { ...current, volumePrices: undefined, salePrice: undefined } : current);
  }, [baseTiers]);

  if (state.status !== "ready" || !currency || !started || !editor.draft) return null;
  const draft = editor.draft;
  const hasOptions = draft.options.length > 0;
  // The form opens above the tabs; going back returns to wherever it was opened from.
  const close = () => router.canGoBack() ? router.back() : router.replace("/products");
  const setHidden = (hidden: boolean) => setValues((current) => ({ ...current, hidden }));
  const setValue = (field: Exclude<keyof ProductFormValues, "hidden">, value: string) => {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, form: undefined, ...(field === "salePrice" ? { volumePrices: undefined } : {}) }));
  };
  const setCategories = (next: readonly CategoryChip[]) => {
    setChips(next);
    setErrors((current) => ({ ...current, categories: undefined }));
  };
  const openVolumePrices = () => {
    router.push(volumePricesHref(undefined, { target: "base", salePrice: values.salePrice }));
  };
  const openEditor = (route: "options" | "variants") => {
    if (!hasOptions && route === "options") editor.setDraft({ ...draft, base: baseOf(values, draft.base.volumePrices) });
    router.push(productPath(undefined, route));
  };
  const save = async () => {
    const invalid = validateProductForm(values, !hasOptions);
    if (Object.keys(invalid).length) { setErrors(invalid); return; }
    if (saving) return;
    const blocker = photoSaveBlocker(photos);
    if (blocker) { setErrors({ form: blocker }); return; }
    photos.reject([]);
    if (!hasOptions) {
      const conflicts = volumeConflictErrors(values, draft.base.volumePrices, currency);
      if (Object.keys(conflicts).length) { setErrors(conflicts); return; }
    }
    const next = hasOptions ? draft : { ...draft, base: baseOf(values, draft.base.volumePrices) };
    if (hasOptions) {
      const rows = rowErrors(next, currency);
      if (Object.keys(rows).length) {
        editor.setErrors({ ...noEditorErrors, rows });
        setErrors({ form: t('reviewMarkedVariants', { count: Object.keys(rows).length }) });
        return;
      }
      if (editorSummary(next).count === 0) { setErrors({ form: t('noVariantsToSave') }); return; }
    }
    setSaving(true);
    if (!await isOnline()) {
      setSaving(false);
      // An earlier attempt that may have reached core stays in doubt: being offline now does not settle it.
      setErrors({ form: uncertain ? t('productCreationUncertain') : t('saveProductError') });
      return;
    }
    productId.current ??= Crypto.randomUUID() as ProductId;
    const result = await products.createProduct({
      id: productId.current,
      country: state.company.country,
      name: values.name,
      ...(values.description === "" ? {} : { description: values.description }),
      photos: photos.toSave(),
      hidden: values.hidden,
      categories: chips,
      draft: next,
      warehouseId: scope.warehouse?.id,
    });
    setSaving(false);
    if (!result.success) {
      const mapped = editorErrorsOf(result.error, next, currency);
      editor.setErrors(mapped);
      if (result.error.code === "WAREHOUSE_NOT_ALLOWED" || result.error.code === "WAREHOUSE_REQUIRED") void scope.refresh();
      const summary = errorSummary(mapped);
      setUncertain(uncertainCodes.includes(result.error.code));
      const photoError = photoFormError(result.error, rejectedPhotoIndexes(result.error));
      photos.reject(rejectedPhotoIndexes(result.error));
      if (photoError) photos.reveal(messageTarget);
      const volume = !hasOptions && isVolumeRefusal(result.error);
      setErrors(photoError ? { form: photoError } : volume ? productErrors(result.error, false, currency) : summary ? { form: summary } : uncertainCodes.includes(result.error.code) ? { form: t('productCreationUncertain') } : productErrors(result.error, hasOptions, currency));
      setConflict(result.error.code === "PRODUCT_ID_CONFLICT");
      return;
    }
    setDirty(false);
    router.replace({ pathname: "/products/[productId]", params: { productId: result.data, created: "1" } });
  };

  return <ThemedView style={styles.page}><SafeAreaView edges={formEdges} style={styles.safe}>
    <ProductForm
      title={t('newProduct')}
      values={values}
      setValue={setValue}
      setHidden={setHidden}
      currency={currency}
      draft={draft}
      errorCount={rowErrorCount(editor.errors)}
      photos={photos}
      categories={chips}
      setCategories={setCategories}
      categorySource={categorySource}
      errors={errors}
      disabled={saving || conflict}
      onSave={() => void save()}
      onClose={close}
      onReviewCatalog={() => { setDirty(false); router.replace("/products"); }}
      onEditOptions={() => openEditor("options")}
      onOpenVariants={() => openEditor("variants")}
      volumeCount={draft.base.volumePrices.length}
      onOpenVolumePrices={openVolumePrices}
      warehouseField={scope.picker ? <WarehousePicker {...scope.picker} onChange={(next) => scope.choose(next, false)} disabled={saving || conflict} /> : undefined}
      stockField={scope.field}
      saving={saving}
      conflict={conflict}
    />
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({ page: { flex: 1 }, safe: { flex: 1 } });
