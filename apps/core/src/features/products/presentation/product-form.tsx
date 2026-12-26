import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Switch } from "@core/app/components/ui/switch";
import { Textarea } from "@core/app/components/ui/textarea";
import { ProductPhotosField, useProductPhotos, type SavedPhoto } from "@core/src/features/products/presentation/product-photos-field";
import { useClientReady } from "@core/app/use-client-ready";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { clearOptions, createDraft, setRow, type EditorDraft, type EditorTier } from "@shared/product-variants";
import type { Currency } from "@shared/money";
import type { PhotosToSave } from "@shared/product-photos";
import type { Edit } from "@shared/product-variants";
import type { FormErrors, SaveFeedback } from "@core/src/features/products/presentation/messages";
import type { OptionBuffer } from "@core/src/features/products/presentation/option-buffer";
import { applyOptionBuffer } from "@core/src/features/products/presentation/option-buffer";
import { categoriesToSend, chipsOf, draftSnapshot, feedbackTargets, hasOptions, hasUnsavedCounts, rowViews, salePriceOf, tableConflicts, tierConflict, tiersAtOrAbove, withoutCounts, withWarehouseStock, type CategoryChip, type FeedbackTargets, type StockField, type TierConflict } from "@core/src/features/products/presentation/product-editor-model";
import { useDiscardGuard } from "@core/src/features/products/presentation/use-discard-guard";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import { salePriceBelowTierText, VolumePricesField } from "@core/src/features/products/presentation/volume-prices-panel";
import { ProductCategoriesCard, useCategoryFetcher } from "@core/src/features/products/presentation/product-categories-card";
import { adoptVariantStatus } from "@core/src/features/products/presentation/variant-modal-model";
import { PriceStockCard } from "@core/src/features/products/presentation/price-stock-card";
import { unitsIn, useWarehouseStock } from "@core/src/features/products/presentation/warehouse-stock";
import { WarehousePicker } from "@core/src/features/products/presentation/warehouse-picker";
import type { WarehouseOption } from "@core/src/features/products/presentation/warehouse-select";

export type ProductFormValues = Readonly<{ name: string; description: string; sku: string; salePrice: string; purchasePrice: string; initialStock: string }>;
export const emptyProductFormValues: ProductFormValues = { name: "", description: "", sku: "", salePrice: "", purchasePrice: "", initialStock: "" };

/** `categories` is the whole ordered list, present only when it differs from the loaded one (omitted = untouched). */
export type ProductFormSubmission = Readonly<{ values: ProductFormValues; photos: PhotosToSave; draft: EditorDraft; hidden: boolean; warehouseId?: string; categories?: readonly ({ id: string } | { name: string })[] }>;
const noCategories: readonly Readonly<{ id: string; name: string }>[] = [];

function ConnectedCategories({ href, chips, onChange, error, disabled }: Readonly<{ href: string; chips: readonly CategoryChip[]; onChange: (chips: readonly CategoryChip[]) => void; error?: string; disabled: boolean }>) {
  const source = useCategoryFetcher(href);
  return <ProductCategoriesCard chips={chips} onChange={onChange} source={source} error={error} disabled={disabled} />;
}

const noFeedback: SaveFeedback = { errors: {}, issues: [] };
const noTargets: FeedbackTargets = { rows: {}, cells: {}, options: {}, values: {}, blockedValues: new Set(), photoGone: new Set() };
const noPhotos: readonly SavedPhoto[] = [];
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
  /** Status, deletion and label of a saved variant in the panel; without it saved variants have no actions. */
  variantActions?: Readonly<{ product: ProductDetailResponse["product"]; action: (variantId: string) => string }>;
  values?: ProductFormValues;
  draft?: EditorDraft;
  /** The names the saved product had, to show «Antes …» for renamed values. */
  originalNames?: Readonly<Record<string, string>>;
  submitLabel?: string;
  /** The photos the product has, primary first. */
  photos?: readonly SavedPhoto[];
  /** The stored visibility of the product; a new product starts visible. */
  hidden?: boolean;
  /** The categories the product has, main first. */
  categories?: readonly Readonly<{ id: string; name: string }>[];
  /** The Categorías route that lists the seller's categories; without it the form has no categories card. */
  categoriesHref?: string;
  /** The person's warehouses and the one whose counts the form opens with, `null` for the sum of all; absent with the feature off. */
  warehouses?: Readonly<{ options: readonly WarehouseOption[]; initial: string | null }>;
};

export function ProductForm({ currency, cancelTo, feedback = noFeedback, pending, onSave, onReload, variantActions, values: initialValues = emptyProductFormValues, draft: initialDraft = emptyDraft, originalNames = {}, submitLabel, photos: savedPhotos = noPhotos, hidden: storedHidden = false, categories: storedCategories = noCategories, categoriesHref, warehouses }: ProductFormProps) {
  const { t, i18n } = useTranslation();
  const errors: FormErrors = feedback.errors;
  const [values, setValues] = useState<ProductFormValues>(initialValues);
  const [draft, setDraft] = useState<EditorDraft>(initialDraft);
  const [hidden, setHidden] = useState(storedHidden);
  const [chips, setChips] = useState<readonly CategoryChip[]>(() => chipsOf(storedCategories));
  const photos = useProductPhotos(savedPhotos);
  const [photosUnusable, setPhotosUnusable] = useState(false);
  const [confirmReload, setConfirmReload] = useState(false);
  const [editingKind, setEditingKind] = useState<"new" | "saved" | null>(null);
  const editingOption = editingKind !== null;
  const [targets, setTargets] = useState<FeedbackTargets>(noTargets);
  // A save the form itself stopped because the sale price is not above a tier; the mark follows the typed values until they pass.
  const [stopped, setStopped] = useState(false);
  // Counts the saves stopped by a marked table cell, so each one moves focus to the first mark again.
  const [stops, setStops] = useState(0);
  // The open panel holds text that was not applied to the draft: saving would send a different value than the field shows.
  const [panelInvalid, setPanelInvalid] = useState(false);
  // The stock is among that text: a count typed and not saved, though the draft does not hold it.
  const [stockInvalid, setStockInvalid] = useState(false);
  // A save stopped by invalid panel text keeps the general notice until the text is fixed.
  const [invalidStop, setInvalidStop] = useState(false);
  if (invalidStop && !panelInvalid) setInvalidStop(false);
  const salePriceField = useRef<HTMLInputElement>(null);
  const submitted = useRef<EditorDraft>(initialDraft);
  // The draft the form opened with follows the status changes the panel saves, so they stop counting as an edit of the form.
  const [openedDraft, setOpenedDraft] = useState(initialDraft);
  const [openedValues, setOpenedValues] = useState(initialValues);
  const opened = useMemo(() => draftSnapshot([openedValues, openedDraft, "keep", storedHidden, chipsOf(storedCategories)]), [openedValues, openedDraft, storedHidden, storedCategories]);
  const stockByWarehouse = useWarehouseStock();
  const [warehouseId, setWarehouseId] = useState(warehouses?.initial ?? null);
  // The warehouse to change to while the person decides about the counts they have not saved.
  const [askedWarehouse, setAskedWarehouse] = useState<Readonly<{ id: string | null }> | null>(null);
  // With one warehouse there is nothing to choose: its counts are edited and the save names it.
  const choosesWarehouse = warehouses !== undefined && warehouses.options.length > 1;
  const everyWarehouse = choosesWarehouse && warehouseId === null;
  // The form submits only through React, so a click before hydration would navigate with a native GET.
  const ready = useClientReady();
  const withOptions = hasOptions(draft);
  const saved = draft.saved;
  const dirty = draftSnapshot([values, draft, "keep", hidden, chips]) !== opened || photos.dirty;
  const guard = useDiscardGuard(dirty);
  // Volume prices live on the only variant: the base of a new product, the single row of a saved one.
  const tiers = withOptions ? noTiers : saved ? draft.rows[0]?.volumePrices ?? noTiers : draft.base.volumePrices;
  const salePrice = salePriceOf(values.salePrice);
  const liveConflict = !withOptions && salePrice !== null ? tierConflict(salePrice, tiers) : null;
  const localMark: TierMark | null = stopped && liveConflict && salePrice !== null ? { conflict: liveConflict, count: tiersAtOrAbove(salePrice, tiers) } : null;
  const tableMarks = useMemo(() => stopped && withOptions ? tableConflicts(draft) : {}, [stopped, withOptions, draft]);
  const markedCells = stopped ? Object.keys(tableMarks).length : 0;
  const coreMark = useMemo(() => volumeMark(feedback), [feedback]);
  const mark = localMark ?? (withOptions ? null : coreMark);
  const salePriceText = mark?.conflict ? salePriceBelowTierText(t, i18n.language, currency, mark.conflict) : errors.salePrice;
  const setTiers = (next: readonly EditorTier[]) => setDraft((current) => current.saved
    ? current.options.length === 0 && current.rows[0] ? setRow(current, current.rows[0].ref, { volumePrices: next }) : current
    : { ...current, base: { ...current.base, volumePrices: next } });

  useEffect(() => {
    guard.holdLeaving();
    setTargets(feedback.issues.length > 0 ? feedbackTargets(submitted.current, feedback.issues) : noTargets);
    const rejected = feedback.issues.filter((issue) => issue.scope === "photo" && issue.index !== undefined).map((issue) => issue.index!);
    const unusable = rejected.length > 0 && !photos.reject(rejected);
    setPhotosUnusable(unusable);
    if (unusable || feedback.errors.photos) photos.focusMessage();
  }, [feedback]); // eslint-disable-line react-hooks/exhaustive-deps

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (editingOption) return;
    const typed = withOptions ? draft : syncValues(draft, values);
    const final = everyWarehouse ? withoutCounts(typed) : typed;
    if (withOptions && panelInvalid) {
      setInvalidStop(true);
      setStops((current) => current + 1);
      return;
    }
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
    onSave({ values, photos: toSave, draft: final, hidden, ...(warehouses && warehouseId ? { warehouseId } : {}), ...categories === undefined ? {} : { categories } });
  }

  const warehouseName = warehouses?.options.find((option) => option.id === warehouseId)?.name ?? "";
  const unsavedCounts = saved && !everyWarehouse && (stockInvalid || hasUnsavedCounts(draft) || (!withOptions && values.initialStock !== openedValues.initialStock));

  /** The saved counts shown become those of the warehouse chosen, or the sum of all; nothing else typed changes. A new product keeps its initial stock. */
  function showWarehouse(next: string | null) {
    setAskedWarehouse(null);
    setWarehouseId(next);
    if (!saved) return;
    const stockOf = (variantId: string) => unitsIn(stockByWarehouse?.data, variantId, next) ?? 0;
    setDraft((current) => withWarehouseStock(current, stockOf));
    setOpenedDraft((current) => withWarehouseStock(current, stockOf));
    const single = withOptions ? undefined : draft.rows[0]?.id;
    if (!single) return;
    const initialStock = String(stockOf(single));
    setValues((current) => ({ ...current, initialStock }));
    setOpenedValues((current) => ({ ...current, initialStock }));
  }
  // A count typed for one warehouse is never shown as another's: it is discarded only if the person says so.
  const chooseWarehouse = (next: string | null) => unsavedCounts ? setAskedWarehouse({ id: next }) : showWarehouse(next);

  const stockField: StockField | undefined = choosesWarehouse ? {
    label: everyWarehouse ? t("productEditor.stockTotal") : t("warehouseStock.stockIn", { name: warehouseName }),
    readOnly: everyWarehouse,
    help: (variantId) => {
      if (everyWarehouse) return t("warehouseStock.chooseToEdit");
      const units = variantId === null ? undefined : unitsIn(stockByWarehouse?.data, variantId, null);
      return units === undefined ? undefined : t("warehouseStock.inAll", { count: units });
    },
  } : undefined;
  const countedIds = rowViews(draft).flatMap(({ row, removal }) => row.id !== null && removal === null && row.status === "active" ? [row.id] : []);
  const warehousePicker = choosesWarehouse && <WarehousePicker id="product-warehouse" options={warehouses.options} value={warehouseId} onChange={chooseWarehouse} countedIds={saved ? countedIds : undefined} disabled={pending} />;

  const commitOption = (buffer: OptionBuffer): Edit => applyOptionBuffer(withOptions ? draft : syncValues(draft, values), buffer);

  /** A status change answered by Yoyos: the draft and the opened baseline adopt only the status, so typed values stay pending. A deletion reloads the product. */
  const adoptAnswered = (answered: ProductDetailResponse["product"], variantId: string, intent: "update" | "status" | "delete") => {
    if (intent !== "status") return;
    setDraft((current) => adoptVariantStatus(current, answered, variantId));
    setOpenedDraft((current) => adoptVariantStatus(current, answered, variantId));
  };
  const reload = () => dirty ? setConfirmReload(true) : onReload?.();
  const reviewed = Object.keys(targets.rows).length;
  const notice = errors.changed ?? errors.inDoubt;
  const fieldError = (key: keyof ProductFormValues) => key === "salePrice" ? salePriceText : errors[key];
  const labels: Readonly<Record<keyof ProductFormValues, string>> = { name: t("products.name"), description: t("products.description"), sku: "SKU", salePrice: `${t("products.salePrice")} (${currency})`, purchasePrice: `${t("products.purchasePrice")} (${currency})`, initialStock: stockField?.label ?? t("products.stock") };
  const field = (key: keyof ProductFormValues) => {
    const error = fieldError(key);
    const stockHelp = key === "initialStock" && saved ? stockField?.help(draft.rows[0]?.id ?? null) : undefined;
    const shared = { id: key, name: key, "aria-invalid": Boolean(error) || undefined, "aria-describedby": [error && `${key}-error`, stockHelp && `${key}-help`].filter(Boolean).join(" ") || undefined, value: values[key], onChange: (event: { target: { value: string } }) => setValues({ ...values, [key]: event.target.value }) };
    const numeric = key === "salePrice" || key === "purchasePrice" || key === "initialStock";
    return <Field data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={key}>{labels[key]}{key === "name" || key === "salePrice" ? " *" : ""}</FieldLabel>
      {key === "description" ? <Textarea {...shared} maxLength={5000} rows={4} />
        : <Input ref={key === "salePrice" ? salePriceField : undefined} {...shared} disabled={key === "initialStock" && stockField?.readOnly} type={numeric ? "number" : "text"} inputMode={key === "initialStock" ? "numeric" : numeric ? "decimal" : undefined}
          step={key === "initialStock" ? "1" : numeric ? "0.01" : undefined} min={key === "salePrice" ? "0.01" : numeric ? "0" : undefined} maxLength={key === "name" ? 200 : key === "sku" ? 100 : undefined} />}
      {error && <FieldError id={`${key}-error`}>{error}</FieldError>}
      {stockHelp && <FieldDescription id={`${key}-help`}>{stockHelp}</FieldDescription>}
      {key === "salePrice" && <VolumePricesField tiers={tiers} salePrice={salePrice} currency={currency} review={mark?.count} onChange={setTiers} />}
    </Field>;
  };

  return <form onSubmit={save} noValidate className="mt-8 flex flex-col gap-6">
    {notice && <Alert variant="warning"><AlertDescription className="flex flex-wrap items-center gap-3">{notice}
      {onReload && <Button type="button" variant="outline" size="sm" onClick={reload}>{t("productEditor.reload")}</Button>}</AlertDescription></Alert>}
    {/* On a phone the photos open the form without their label, the categories follow the product data and «Precio y stock», which grows with the variants, comes last; on a wide screen photos and categories sit in the right column. */}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] xl:grid-cols-[minmax(0,1fr)_21rem] lg:grid-rows-[auto_auto_1fr]">
      <Field orientation="horizontal" data-disabled={pending || undefined} className="w-auto items-center justify-self-end gap-3 lg:col-start-2 lg:row-start-1">
        <FieldLabel htmlFor="hidden">{t("products.hideProduct")}</FieldLabel>
        <Switch id="hidden" name="hidden" checked={hidden} disabled={pending} onCheckedChange={setHidden} />
      </Field>
      <aside className="contents lg:col-start-2 lg:row-span-2 lg:row-start-2 lg:grid lg:gap-5">
      <div className="-order-1 lg:order-none"><ProductPhotosField photos={photos} error={errors.photos ?? (photosUnusable ? t("productPhotos.unusableField") : undefined)} /></div>
      {categoriesHref !== undefined && <div className="order-1 lg:order-none"><ConnectedCategories href={categoriesHref} chips={chips} onChange={setChips} error={errors.categories} disabled={pending} /></div>}
      </aside>
      <section aria-labelledby="product-data-heading" className="grid gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
        <h2 id="product-data-heading" className="text-base font-semibold">{t("products.data")}</h2>
        {field("name")}
        {field("description")}
      </section>
      <div className="order-2 grid min-w-0 gap-4 lg:order-none lg:col-start-1 lg:row-start-3">
        <PriceStockCard warehouseId={warehouseId} draft={draft} setDraft={setDraft} photoField={photos.field} onReload={onReload && reload} actions={variantActions && { ...variantActions, pendingEdits: dirty, onReload: reload, onAnswered: adoptAnswered }}
          currency={currency} originalNames={originalNames} targets={targets} tableMarks={tableMarks} focusMarks={stops} onPanelInvalid={(invalid, stock) => { setPanelInvalid(invalid); setStockInvalid(stock); }} commitOption={commitOption} onEditingChange={setEditingKind} disabled={pending}
          onClearOptions={() => setDraft((current) => clearOptions(current))}
          warehousePicker={warehousePicker} stockField={stockField}
          simpleFields={<div className="grid gap-4 @[36rem]:grid-cols-2">{field("salePrice")}{field("purchasePrice")}
            {warehousePicker && <div className="@[36rem]:col-start-1">{warehousePicker}</div>}
            <div className="@[36rem]:col-start-1">{field("initialStock")}</div>{field("sku")}</div>} />
      </div>
    </div>
    {(localMark || markedCells > 0 || invalidStop) && <Alert variant="destructive"><AlertDescription>{t("volumePrices.reviewFields", { count: localMark ? 1 : markedCells + (invalidStop ? 1 : 0) })}</AlertDescription></Alert>}
    {reviewed > 0 && <Alert variant="destructive"><AlertDescription>{t("productEditor.reviewVariants", { count: reviewed })}</AlertDescription></Alert>}
    {errors.form && <Alert variant="destructive"><AlertDescription>{errors.form}</AlertDescription></Alert>}
    <div className="flex flex-wrap gap-3 border-t border-border pt-5">
      <Button type="submit" disabled={pending || !ready || editingOption} aria-describedby={editingOption ? "save-blocked" : undefined}>{pending ? t("products.saving") : submitLabel ?? t("products.save")}</Button>
      <Button asChild variant="outline"><Link to={cancelTo}>{t("products.cancel")}</Link></Button>
      {editingOption && <p id="save-blocked" className="basis-full text-sm text-muted-foreground">{t(editingKind === "new" ? "productEditor.finishNewOption" : "productEditor.finishOption")}</p>}
    </div>
    {guard.dialog}
    {askedWarehouse && <ConfirmDialog title={t("warehouseStock.discardTitle")} description={t("warehouseStock.discardDescription", { name: warehouseName })} confirm={t("warehouseStock.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => showWarehouse(askedWarehouse.id)} onCancel={() => setAskedWarehouse(null)} />}
    {confirmReload && <ConfirmDialog title={t("productEditor.discardTitle")} description={t("productEditor.discardDescription")} confirm={t("productEditor.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => { setConfirmReload(false); guard.allowLeaving(); onReload?.(); }} onCancel={() => setConfirmReload(false)} />}
  </form>;
}
