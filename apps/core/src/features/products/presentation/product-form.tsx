import { useTranslation } from "react-i18next";
import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Switch } from "@core/app/components/ui/switch";
import { Textarea } from "@core/app/components/ui/textarea";
import { ProductPhotosField, useProductPhotos, type SavedPhoto } from "@core/src/features/products/presentation/product-photos-field";
import { usePhotoUploads } from "@core/src/features/products/presentation/use-photo-uploads";
import { useClientReady } from "@core/app/use-client-ready";
import { useValuePhotos } from "@core/src/features/products/presentation/use-value-photos";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { productText } from "@core/src/features/products/presentation/messages";
import { adoptVariant, clearOptions, createDraft, setRow, type EditorDraft, type EditorTier } from "@shared/product-variants";
import type { Currency } from "@shared/money";
import type { PhotosToSave } from "@shared/product-photos";
import type { Edit } from "@shared/product-variants";
import type { FormErrors, SaveFeedback } from "@core/src/features/products/presentation/messages";
import type { OptionBuffer } from "@core/src/features/products/presentation/option-buffer";
import { applyOptionBuffer } from "@core/src/features/products/presentation/option-buffer";
import { categoriesToSend, chipsOf, draftSnapshot, feedbackTargets, hasOptions, salePriceOf, stockTotal, tableConflicts, tierConflict, tiersAtOrAbove, type CategoryChip, type FeedbackTargets, type TierConflict } from "@core/src/features/products/presentation/product-editor-model";
import { useDiscardGuard } from "@core/src/features/products/presentation/use-discard-guard";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import { salePriceBelowTierText, VolumePricesField } from "@core/src/features/products/presentation/volume-prices-panel";
import { ProductCategoriesCard, useCategoryFetcher } from "@core/src/features/products/presentation/product-categories-card";
import { adoptVariantKeepingStock, adoptVariantStatus } from "@core/src/features/products/presentation/variant-modal-model";
import { VariantsCard } from "@core/src/features/products/presentation/variants-card";

export type ProductFormValues = Readonly<{ name: string; description: string; sku: string; salePrice: string; purchasePrice: string; initialStock: string }>;
export const emptyProductFormValues: ProductFormValues = { name: "", description: "", sku: "", salePrice: "", purchasePrice: "", initialStock: "" };

/** `categories` is the whole ordered list, present only when it differs from the loaded one (omitted = untouched). */
/** `valuePhotos` is by value id: `untouched` or the value's whole ordered list. */
export type ProductFormSubmission = Readonly<{ values: ProductFormValues; photos: PhotosToSave; valuePhotos: Readonly<Record<string, PhotosToSave>>; draft: EditorDraft; hidden: boolean; categories?: readonly ({ id: string } | { name: string })[] }>;
const noCategories: readonly Readonly<{ id: string; name: string }>[] = [];

function ConnectedCategories({ href, chips, onChange, error, disabled }: Readonly<{ href: string; chips: readonly CategoryChip[]; onChange: (chips: readonly CategoryChip[]) => void; error?: string; disabled: boolean }>) {
  const source = useCategoryFetcher(href);
  return <ProductCategoriesCard chips={chips} onChange={onChange} source={source} error={error} disabled={disabled} />;
}

const noFeedback: SaveFeedback = { errors: {}, issues: [] };
const noTargets: FeedbackTargets = { rows: {}, cells: {}, options: {}, values: {}, blockedValues: new Set() };
const noPhotos: readonly SavedPhoto[] = [];
/** The save's own texts for value photos go next to their options, after the editor's own targets. */
const withValuePhotoTexts = (targets: FeedbackTargets, texts: Readonly<Record<string, string>>): FeedbackTargets =>
  Object.keys(texts).length === 0 ? targets : { ...targets, options: { ...texts, ...targets.options } };
const noTiers: readonly EditorTier[] = [];

/** What marks the link and the sale price: the tier the price is not above and how many tiers to review. */
type TierMark = Readonly<{ conflict: TierConflict | null; count: number }>;
const emptyDraft = createDraft({ sku: null, salePrice: 0, purchasePrice: null, stock: 0, volumePrices: [] });
/** What core's refusal says about volume prices: the stored tier the sale price is not above and the tiers it refused. */
function volumeMark(feedback: SaveFeedback): TierMark | null {
  const conflict = feedback.issues.find((issue) => issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" && issue.minQuantity !== undefined && issue.minimum !== undefined);
  const refused = new Set(feedback.issues.filter((issue) => issue.field === "volumePrices").map((issue) => issue.tierIndex ?? "all"));
  if (!conflict && refused.size === 0) return null;
  return { conflict: conflict ? { minQuantity: conflict.minQuantity!, minimum: conflict.minimum! } : null, count: refused.size + (conflict ? 1 : 0) };
}
const amount = (text: string): number | null => text.trim() === "" ? null : Number(text);

/** The form's own fields for a product without options go into the draft: the base of a new product, the single row of a saved one. */
export function syncValues(draft: EditorDraft, values: ProductFormValues): EditorDraft {
  const sku = values.sku.trim() === "" ? null : values.sku;
  const salePrice = Number(values.salePrice) || 0;
  const purchasePrice = amount(values.purchasePrice);
  if (!draft.saved) return { ...draft, base: { sku, salePrice, purchasePrice, stock: Number(values.initialStock) || 0, volumePrices: draft.base.volumePrices } };
  const stock = values.initialStock.trim() === "" ? undefined : Number(values.initialStock);
  return draft.options.length === 0 && draft.rows[0] ? setRow(draft, draft.rows[0].ref, { sku, salePrice, purchasePrice, ...stock === undefined ? {} : { stock } }) : draft;
}

export type ProductFormProps = {
  currency: Currency;
  cancelTo: string;
  feedback?: SaveFeedback;
  pending: boolean;
  onSave: (submission: ProductFormSubmission) => void;
  /** Reloads the saved product, after the discard confirmation when the form has changes. */
  onReload?: () => void;
  /** Edits a saved variant in a modal over the form; without it saved rows are plain text. */
  variantModal?: Readonly<{ product: ProductDetailResponse["product"]; action: (variantId: string) => string }>;
  values?: ProductFormValues;
  draft?: EditorDraft;
  /** The names the saved product had, to show «Antes …» for renamed values. */
  originalNames?: Readonly<Record<string, string>>;
  submitLabel?: string;
  /** The photos the product has, primary first. */
  photos?: readonly SavedPhoto[];
  /** The saved options with their values' photos, to load each value's photo field. */
  detailOptions?: ProductDetailResponse["product"]["options"];
  /** The stored visibility of the product; a new product starts visible. */
  hidden?: boolean;
  /** The categories the product has, main first. */
  categories?: readonly Readonly<{ id: string; name: string }>[];
  /** The Categorías route that lists the seller's categories; without it the form has no categories card. */
  categoriesHref?: string;
};

export function ProductForm({ currency, cancelTo, feedback = noFeedback, pending, onSave, onReload, variantModal, values: initialValues = emptyProductFormValues, draft: initialDraft = emptyDraft, originalNames = {}, submitLabel, photos: savedPhotos = noPhotos, detailOptions, hidden: storedHidden = false, categories: storedCategories = noCategories, categoriesHref }: ProductFormProps) {
  const { t, i18n } = useTranslation();
  const errors: FormErrors = feedback.errors;
  const [values, setValues] = useState<ProductFormValues>(initialValues);
  const [draft, setDraft] = useState<EditorDraft>(initialDraft);
  const [hidden, setHidden] = useState(storedHidden);
  const [chips, setChips] = useState<readonly CategoryChip[]>(() => chipsOf(storedCategories));
  const uploads = usePhotoUploads();
  const photos = useProductPhotos(savedPhotos, uploads);
  const valuePhotos = useValuePhotos(detailOptions, uploads);
  const [valuePhotoText, setValuePhotoText] = useState<Readonly<{ options: Readonly<Record<string, string>>; form?: string }>>({ options: {} });
  const [openRequest, setOpenRequest] = useState<Readonly<{ optionId: string; valueId: string; nonce: number }>>();
  const [photosUnusable, setPhotosUnusable] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [editingKind, setEditingKind] = useState<"new" | "saved" | null>(null);
  const editingOption = editingKind !== null;
  const [targets, setTargets] = useState<FeedbackTargets>(noTargets);
  // A save the form itself stopped because the sale price is not above a tier; the mark follows the typed values until they pass.
  const [stopped, setStopped] = useState(false);
  // Counts the saves stopped by a marked table cell, so each one moves focus to the first mark again.
  const [stops, setStops] = useState(0);
  // The bulk «Editar precio» dialog closed: the table marks show at once, without the stopped-save notice or focus move.
  const [bulkPriced, setBulkPriced] = useState(false);
  const salePriceField = useRef<HTMLInputElement>(null);
  const submitted = useRef<EditorDraft>(initialDraft);
  // The draft the form opened with follows the variants the modal saves, so what the modal saved stops counting as an edit of the form.
  const [openedDraft, setOpenedDraft] = useState(initialDraft);
  const opened = useMemo(() => draftSnapshot([initialValues, openedDraft, "keep", storedHidden, chipsOf(storedCategories)]), [initialValues, openedDraft, storedHidden, storedCategories]);
  // The form submits only through React, so a click before hydration would navigate with a native GET.
  const ready = useClientReady();
  const withOptions = hasOptions(draft);
  const saved = draft.saved;
  const fields: readonly (keyof ProductFormValues)[] = withOptions ? ["name", "description"] : ["name", "description", "sku", "salePrice", "purchasePrice", "initialStock"];
  const dirty = draftSnapshot([values, draft, "keep", hidden, chips]) !== opened || photos.dirty || valuePhotos.appliedDirty(draft) || valuePhotos.hasWorkingChanges;
  const guard = useDiscardGuard(dirty);
  // Volume prices live on the only variant: the base of a new product, the single row of a saved one.
  const tiers = withOptions ? noTiers : saved ? draft.rows[0]?.volumePrices ?? noTiers : draft.base.volumePrices;
  const salePrice = salePriceOf(values.salePrice);
  const liveConflict = !withOptions && salePrice !== null ? tierConflict(salePrice, tiers) : null;
  const localMark: TierMark | null = stopped && liveConflict && salePrice !== null ? { conflict: liveConflict, count: tiersAtOrAbove(salePrice, tiers) } : null;
  const tableMarks = useMemo(() => (stopped || bulkPriced) && withOptions ? tableConflicts(draft) : {}, [stopped, bulkPriced, withOptions, draft]);
  const markedCells = stopped ? Object.keys(tableMarks).length : 0;
  const coreMark = useMemo(() => volumeMark(feedback), [feedback]);
  const mark = localMark ?? (withOptions ? null : coreMark);
  const salePriceText = mark?.conflict ? salePriceBelowTierText(t, i18n.language, currency, mark.conflict) : errors.salePrice;
  const setTiers = (next: readonly EditorTier[]) => setDraft((current) => current.saved
    ? current.options.length === 0 && current.rows[0] ? setRow(current, current.rows[0].ref, { volumePrices: next }) : current
    : { ...current, base: { ...current.base, volumePrices: next } });

  /** A save refused for value photos: the thumbnails are marked, the text goes next to the option and the option opens on the value's photo button. */
  function rejectValuePhotos(refused: SaveFeedback) {
    const issues = refused.issues.filter((issue) => issue.scope === "value" && issue.field === "photoIds");
    valuePhotos.reject(issues.map((issue) => ({ ...issue, message: issue.message })) as never);
    if (issues.length === 0) return setValuePhotoText({ options: {} });
    const t = productText(i18n.language === "pt" ? "pt" : "es");
    const texts: Record<string, string> = {};
    let form: string | undefined;
    let request: { optionId: string; valueId: string } | undefined;
    for (const issue of issues) {
      const option = submitted.current.options.find((candidate) => candidate.values.some((value) => value.id === issue.valueId));
      const value = option?.values.find((candidate) => candidate.id === issue.valueId);
      if (!option || !value) { form = t("productValuePhotos.unusableAny"); continue; }
      texts[option.id] ??= t(issue.reason === "TOO_MANY_PHOTOS" ? "productValuePhotos.tooMany" : "productValuePhotos.unusable", { name: value.name });
      request ??= { optionId: option.id, valueId: value.id };
    }
    setValuePhotoText({ options: texts, ...form ? { form } : {} });
    if (request) setOpenRequest((current) => ({ ...request!, nonce: (current?.nonce ?? 0) + 1 }));
  }

  useEffect(() => {
    guard.holdLeaving();
    setTargets(feedback.issues.length > 0 ? feedbackTargets(submitted.current, feedback.issues) : noTargets);
    const rejected = feedback.issues.filter((issue) => issue.scope === "photo" && issue.index !== undefined).map((issue) => issue.index!);
    const unusable = rejected.length > 0 && !photos.reject(rejected);
    setPhotosUnusable(unusable);
    if (unusable || feedback.errors.photos) photos.focusMessage();
    rejectValuePhotos(feedback);
  }, [feedback]); // eslint-disable-line react-hooks/exhaustive-deps

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editingOption) return;
    const final = withOptions ? draft : syncValues(draft, values);
    if (withOptions && Object.keys(tableConflicts(draft)).length > 0) {
      setStopped(true);
      setStops((current) => current + 1);
      return;
    }
    // The form checks the price it is about to send, also for a new product whose only variant is the base; an empty price is core's required check.
    const row = withOptions ? null : final.saved ? final.rows[0] : final.base;
    if (row && salePrice !== null && tierConflict(salePrice, row.volumePrices)) {
      setStopped(true);
      salePriceField.current?.focus();
      return;
    }
    setStopped(false);
    const toSave = photos.prepareSave();
    if (!toSave) return;
    setPhotosUnusable(false);
    submitted.current = final;
    guard.allowLeaving();
    const categories = categoriesHref === undefined ? undefined : categoriesToSend(storedCategories, chips);
    onSave({ values, photos: toSave, valuePhotos: valuePhotos.toSave(final), draft: final, hidden, ...categories === undefined ? {} : { categories } });
  }

  const commitOption = (buffer: OptionBuffer): Edit => applyOptionBuffer(withOptions ? draft : syncValues(draft, values), buffer);

  /** A variant answered to the modal: an update is adopted keeping a typed stock and the opened baseline adopts it whole; a status change adopts only the status in both. */
  const adoptAnswered = (answered: ProductDetailResponse["product"], variantId: string, intent: "update" | "status" | "delete") => {
    const adopt = intent === "status" ? adoptVariantStatus : adoptVariantKeepingStock;
    setDraft((current) => adopt(current, answered, variantId));
    setOpenedDraft((current) => intent === "status" ? adoptVariantStatus(current, answered, variantId) : adoptVariant(current, answered, variantId));
  };
  const reload = () => dirty ? setConfirmReload(true) : onReload?.();
  const reviewed = Object.keys(targets.rows).length;
  const notice = errors.changed ?? errors.inDoubt;
  const readOnlyStock = withOptions;
  const fieldError = (key: keyof ProductFormValues) => key === "salePrice" ? salePriceText : errors[key];

  return <form onSubmit={save} noValidate className="mt-8 flex flex-col gap-6">
    {notice && <Alert variant="warning"><AlertDescription className="flex flex-wrap items-center gap-3">{notice}
      {onReload && <Button type="button" variant="outline" size="sm" onClick={reload}>{t("productEditor.reload")}</Button>}</AlertDescription></Alert>}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_1fr]">
      <Field orientation="horizontal" data-disabled={pending || undefined} className="w-auto items-center justify-self-end gap-3 lg:col-start-2 lg:row-start-1">
        <FieldLabel htmlFor="hidden">{t("products.hideProduct")}</FieldLabel>
        <Switch id="hidden" name="hidden" checked={hidden} disabled={pending} onCheckedChange={setHidden} />
      </Field>
      <div className="grid gap-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
      <section aria-labelledby="product-data-heading" className="grid gap-4 sm:grid-cols-2">
        <h2 id="product-data-heading" className="text-base font-semibold sm:col-span-2">{t("products.data")}</h2>
      {fields.map((key) => {
        const label = { name: t("products.name"), description: t("products.description"), sku: "SKU", salePrice: `${t("products.salePrice")} (${currency})`, purchasePrice: `${t("products.purchasePrice")} (${currency})`, initialStock: saved ? t("products.stock") : t("products.initialStock") }[key];
        const wide = key === "name" || key === "description";
        return <Fragment key={key}>
          {key === "sku" && saved && <h2 className="pt-2 text-base font-semibold sm:col-span-2">{t("products.priceVariant")}</h2>}
          <Field data-invalid={Boolean(fieldError(key))} className={wide ? "sm:col-span-2" : ""}>
          <FieldLabel htmlFor={key}>{label}{key === "name" || key === "salePrice" ? " *" : ""}</FieldLabel>
          {key === "description" ? <Textarea id={key} name={key} aria-invalid={Boolean(fieldError(key)) || undefined} aria-describedby={fieldError(key) ? `${key}-error` : undefined} value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} maxLength={5000} rows={4} /> :
            <Input ref={key === "salePrice" ? salePriceField : undefined} id={key} name={key} aria-invalid={Boolean(fieldError(key)) || undefined} aria-describedby={fieldError(key) ? `${key}-error` : undefined} value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} type={key === "salePrice" || key === "purchasePrice" || key === "initialStock" ? "number" : "text"} inputMode={key === "initialStock" ? "numeric" : key === "salePrice" || key === "purchasePrice" ? "decimal" : undefined} step={key === "initialStock" ? "1" : key === "salePrice" || key === "purchasePrice" ? "0.01" : undefined} min={key === "salePrice" ? "0.01" : key === "purchasePrice" || key === "initialStock" ? "0" : undefined} maxLength={key === "name" ? 200 : key === "sku" ? 100 : undefined} />}
          {fieldError(key) && <FieldError id={`${key}-error`}>{fieldError(key)}</FieldError>}
          {key === "salePrice" && <VolumePricesField tiers={tiers} salePrice={salePrice} currency={currency} review={mark?.count} onChange={setTiers} />}
          </Field>
        </Fragment>;
      })}
      {readOnlyStock && <Field>
        <FieldLabel htmlFor="initialStock">{t("products.stock")}</FieldLabel>
        <Input id="initialStock" name="initialStock" value={stockTotal(draft) ?? "—"} readOnly aria-readonly="true" aria-describedby="stock-help" className="bg-muted text-muted-foreground" />
        <p id="stock-help" className="text-sm text-muted-foreground">{saved ? t("productEditor.stockSumActive") : t("productEditor.stockSum")}</p>
      </Field>}
      </section>
      <VariantsCard draft={draft} setDraft={setDraft} variantModal={variantModal && { ...variantModal, pendingEdits: dirty, onReload: reload, onAnswered: adoptAnswered }} currency={currency} originalNames={originalNames} targets={withValuePhotoTexts(targets, valuePhotoText.options)} tableMarks={tableMarks} focusMarks={stops} onBulkPrice={() => setBulkPriced(true)} commitOption={commitOption} onEditingChange={setEditingKind}
        onClearOptions={() => setDraft((current) => clearOptions(current))} valuePhotos={valuePhotos} uploads={uploads} openRequest={openRequest} />
      </div>
      <aside className="grid gap-5 lg:col-start-2 lg:row-start-2">
      <ProductPhotosField photos={photos} error={errors.photos ?? (photosUnusable ? t("productPhotos.unusableField") : undefined)} />
      {categoriesHref !== undefined && <ConnectedCategories href={categoriesHref} chips={chips} onChange={setChips} error={errors.categories} disabled={pending} />}
      </aside>
    </div>
    {(localMark || markedCells > 0) && <Alert variant="destructive"><AlertDescription>{t("volumePrices.reviewFields", { count: localMark ? 1 : markedCells })}</AlertDescription></Alert>}
    {reviewed > 0 && <Alert variant="destructive"><AlertDescription>{t("productEditor.reviewVariants", { count: reviewed })}</AlertDescription></Alert>}
    {valuePhotoText.form && <Alert variant="destructive"><AlertDescription>{valuePhotoText.form}</AlertDescription></Alert>}
    {errors.form && <Alert variant="destructive"><AlertDescription>{errors.form}</AlertDescription></Alert>}
    <div className="flex flex-wrap gap-3 border-t border-border pt-5">
      <Button type="submit" disabled={pending || !ready || editingOption} aria-describedby={editingOption ? "save-blocked" : undefined}>{pending ? t("products.saving") : submitLabel ?? t("products.save")}</Button>
      <Button asChild variant="outline"><Link to={cancelTo}>{t("products.cancel")}</Link></Button>
      {editingOption && <p id="save-blocked" className="basis-full text-sm text-muted-foreground">{t(editingKind === "new" ? "productEditor.finishNewOption" : "productEditor.finishOption")}</p>}
    </div>
    {guard.dialog}
    {confirmReload && <ConfirmDialog title={t("productEditor.discardTitle")} description={t("productEditor.discardDescription")} confirm={t("productEditor.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => { setConfirmReload(false); guard.allowLeaving(); onReload?.(); }} onCancel={() => setConfirmReload(false)} />}
  </form>;
}
