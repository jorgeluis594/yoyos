import { ViewMovementsLink } from "@core/src/features/products/presentation/stock-movements-link";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { formatCurrency } from "@core/app/format-currency";
import type { PhotoField } from "@shared/product-photos";
import { applyBulk, removeRow, setRow, type EditorDraft, type EditorRow, type RowPatch } from "@shared/product-variants";
import { rowPhoto } from "@shared/variant-photos";
import { isValidStock, salePriceOf, tiersAtOrAbove, type FeedbackTargets, type RowView, type StockField, type TierConflict } from "@core/src/features/products/presentation/product-editor-model";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";
import { VariantActions, type VariantActionsConfig } from "@core/src/features/products/presentation/variant-actions";
import { groupValues, photoNote, replacesText, tickedTitle, valuesText, type PanelValue, type Selection } from "@core/src/features/products/presentation/variant-panel-model";
import { VariantPhotoChooser } from "@core/src/features/products/presentation/variant-photo-chooser";
import { salePriceBelowTierText, VolumePricesField } from "@core/src/features/products/presentation/volume-prices-panel";

type Key = "salePrice" | "purchasePrice" | "stock";
type Parsed = Readonly<{ ok: true; value: number | null }> | Readonly<{ ok: false }>;
const money = (amount: number | null) => amount === null ? "" : amount.toFixed(2);

/** What a typed text means for a field: an empty purchase price clears it, an empty stock is 0, an empty sale price is not valid. */
function parse(key: Key, text: string): Parsed {
  if (key === "salePrice") { const price = salePriceOf(text); return price === null ? { ok: false } : { ok: true, value: price }; }
  if (text.trim() === "") return { ok: true, value: key === "stock" ? 0 : null };
  const number = Number(text);
  if (key === "stock") return isValidStock(number) ? { ok: true, value: number } : { ok: false };
  return Number.isFinite(number) && number >= 0 ? { ok: true, value: number } : { ok: false };
}
const invalidText = (t: TFunction, key: Key) => t(`productEditor.panel.${key}Invalid`);
const inputProps: Readonly<Record<Key, Partial<ComponentProps<typeof Input>>>> = {
  salePrice: { type: "number", inputMode: "decimal", step: "0.01", min: "0.01" },
  purchasePrice: { type: "number", inputMode: "decimal", step: "0.01", min: "0" },
  stock: { type: "number", inputMode: "numeric", step: "1", min: "0" },
};

export type PanelProps = Readonly<{
  draft: EditorDraft;
  edit: (change: (draft: EditorDraft) => EditorDraft) => void;
  selection: Selection;
  targets: readonly RowView[];
  currency: string;
  photoField: PhotoField;
  cells: FeedbackTargets["cells"];
  tableMarks: Readonly<Record<string, TierConflict>>;
  actions?: VariantActionsConfig;
  disabled: boolean;
  titleRef: Ref<HTMLHeadingElement>;
  /** The open row was removed: the panel goes back to «All». */
  onRemoved: () => void;
  /** Tells whether a field, and the stock among them, holds text that is not applied to the draft; cleared when the panel closes. */
  onInvalid?: (invalid: boolean, stock: boolean) => void;
  /** Changes on each save the form stopped: the invalid fields show their text even if the seller never left them. */
  focusMarks: number;
  /** Whose counts the targets hold: one warehouse's, or all of them (`null`). */
  warehouseId: string | null;
  stockField?: StockField;
}>;

const keys: readonly Key[] = ["salePrice", "purchasePrice", "stock"];

/** Reports the panel's invalid state to the form, and clears it when the panel goes away. */
function useReportInvalid(invalid: boolean, stock: boolean, onInvalid?: PanelProps["onInvalid"]) {
  useEffect(() => {
    onInvalid?.(invalid, stock);
    return () => onInvalid?.(false, false);
  }, [invalid, stock]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** True once a save was stopped after this panel opened. */
function useStoppedSave(focusMarks: number): boolean {
  const [opened] = useState(focusMarks);
  return focusMarks !== opened;
}

/**
 * A count typed for one warehouse is never shown as another's: `reset` drops it when the warehouse changes, during the render that brings the new counts.
 * Only on a saved product: the initial stock typed on a new one stays. The panel is not remounted: an invalid price would be lost.
 */
function useWarehouseReset(warehouseId: string | null, saved: boolean, reset: () => void) {
  const [seen, setSeen] = useState(warehouseId);
  if (seen === warehouseId) return;
  setSeen(warehouseId);
  if (saved) reset();
}

/** The right side of «Precio y stock»: one variant, or several at once («All» or the ticked rows). */
export function VariantPanel(props: PanelProps) {
  const { t } = useTranslation();
  const { selection, targets, titleRef } = props;
  if (targets.length === 0) return <div className="grid gap-2">
    <h3 ref={titleRef} tabIndex={-1} className="text-base font-semibold rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">{t("productEditor.panel.all")}</h3>
    <p className="text-sm text-muted-foreground">{t("productEditor.noActive")}</p>
  </div>;
  if (targets.length === 1) return <OnePanel {...props} view={targets[0]} />;
  return <SeveralPanel {...props} all={selection.kind === "all"} />;
}

/** The help under the stock takes the width of both columns, below stock and SKU: the dense grid still puts SKU beside the stock. */
const fieldsGrid = "grid grid-flow-row-dense gap-4 gap-x-3 @[19rem]:grid-cols-2";
const stockHelpId = "panel-stock-help";
function StockHelp({ text, children }: Readonly<{ text: string; children?: ReactNode }>) {
  return <div className="-mt-2 grid justify-items-start gap-2 @[19rem]:col-span-2">
    <FieldDescription id={stockHelpId}>{text}</FieldDescription>
    {children}
  </div>;
}

/** The ids of what a screen reader adds to a field. */
const describedBy = (...ids: readonly (string | false | undefined)[]) => ids.filter(Boolean).join(" ") || undefined;

function PanelField({ id, label, error, help, children }: Readonly<{ id: string; label: string; error?: string; help?: ReactNode; children: ReactNode }>) {
  return <Field data-invalid={Boolean(error) || undefined}>
    <FieldLabel htmlFor={id}>{label}</FieldLabel>
    {children}
    {help}
    {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
  </Field>;
}

function OnePanel({ view, draft, edit, currency, photoField, cells, tableMarks, actions, disabled, titleRef, onRemoved, onInvalid, focusMarks, warehouseId, stockField }: PanelProps & Readonly<{ view: RowView }>) {
  const { t, i18n } = useTranslation();
  const { row, label } = view;
  const [texts, setTexts] = useState<Readonly<Record<Key, string>>>({ salePrice: money(row.salePrice), purchasePrice: money(row.purchasePrice), stock: String(row.stock) });
  const [sku, setSku] = useState(row.sku ?? "");
  const [left, setLeft] = useState<ReadonlySet<Key>>(new Set());
  useWarehouseReset(warehouseId, draft.saved, () => {
    setTexts((current) => ({ ...current, stock: String(row.stock) }));
    setLeft((current) => new Set([...current].filter((key) => key !== "stock")));
  });
  const set = (patch: RowPatch) => edit((current) => setRow(current, row.ref, patch));
  const inactive = row.status !== "active";
  const mark = tableMarks[row.ref];
  const salePrice = salePriceOf(texts.salePrice);
  const stoppedSave = useStoppedSave(focusMarks);
  useReportInvalid(keys.some((key) => !parse(key, texts[key]).ok), !parse("stock", texts.stock).ok, onInvalid);
  function change(key: Key, text: string) {
    setTexts({ ...texts, [key]: text });
    const parsed = parse(key, text);
    if (parsed.ok) set({ [key]: parsed.value } as RowPatch);
  }
  const errorOf = (key: Key) => (left.has(key) || stoppedSave) && !parse(key, texts[key]).ok ? invalidText(t, key)
    : cells[row.ref]?.[key] ?? (key === "salePrice" && mark ? salePriceBelowTierText(t, i18n.language, currency, mark) : undefined);
  const skuError = cells[row.ref]?.sku;
  const stockHelp = stockField?.help(row.id);
  const field = (key: Key, text: string, extra?: ReactNode) => {
    const id = `panel-${key}`;
    const error = errorOf(key);
    return <PanelField id={id} label={text} error={error} help={extra}>
      <Input id={id} value={texts[key]} disabled={disabled || (key === "stock" && stockField?.readOnly)} onChange={(event) => change(key, event.target.value)} onBlur={() => setLeft(new Set([...left, key]))}
        aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(error && `${id}-error`, key === "stock" && stockHelp && stockHelpId)} data-tier-mark={key === "salePrice" && mark ? "" : undefined} {...inputProps[key]} />
    </PanelField>;
  };
  const movements = row.id !== null && <ViewMovementsLink variantId={row.id} />;
  function quitar() {
    edit((current) => { const next = removeRow(current, row.ref); return next.success ? next.data : current; });
    onRemoved();
  }
  return <div className="grid gap-4">
    <div className="grid gap-1">
      <h3 ref={titleRef} tabIndex={-1} className="flex flex-wrap items-center gap-2 text-base font-semibold rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">{label}
        {inactive && <span className="text-sm font-normal text-muted-foreground">{t("productEditor.tagInactive")}</span>}</h3>
      {inactive && <p className="text-sm text-muted-foreground">{t("productEditor.panel.inactive")}</p>}
    </div>
    <PanelPhoto targets={[view]} field={photoField} editable={!inactive && !disabled} onApply={(photoId) => set({ photoId })} />
    <div className={fieldsGrid}>
      {field("salePrice", `${t("productEditor.salePrice")} (${currency}) *`,
        <VolumePricesField tiers={row.volumePrices} salePrice={salePrice} currency={currency} subtitle={label} review={mark && salePrice !== null ? tiersAtOrAbove(salePrice, row.volumePrices) : undefined} onChange={(volumePrices) => set({ volumePrices })} />)}
      {field("purchasePrice", `${t("productEditor.purchasePrice")} (${currency})`)}
      {field("stock", stockField?.label ?? t("productEditor.stock"), !stockHelp && movements)}
      {stockHelp && <StockHelp text={stockHelp}>{movements}</StockHelp>}
      <PanelField id="panel-sku" label={t("productEditor.sku")} error={skuError}>
        <Input id="panel-sku" value={sku} maxLength={100} disabled={disabled} aria-invalid={Boolean(skuError) || undefined} aria-describedby={skuError ? "panel-sku-error" : undefined} onChange={(event) => { setSku(event.target.value); set({ sku: event.target.value.trim() === "" ? null : event.target.value }); }} />
      </PanelField>
    </div>
    {row.id !== null && actions && <VariantActions config={actions} row={row} disabled={disabled} />}
    {row.id === null && view.removal === null && draft.options.length > 0 && <div className="border-t border-border pt-4">
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={quitar}>{t("productEditor.panel.removeVariant")}</Button>
    </div>}
  </div>;
}

function SeveralPanel({ draft, targets, edit, currency, photoField, tableMarks, disabled, titleRef, all, onInvalid, focusMarks, warehouseId, stockField }: PanelProps & Readonly<{ all: boolean }>) {
  const { t, i18n } = useTranslation();
  const [typed, setTyped] = useState<Partial<Record<Key, string>>>({});
  const [before, setBefore] = useState<Partial<Record<Key, ReadonlyMap<string, PanelValue>>>>({});
  const [left, setLeft] = useState<ReadonlySet<Key>>(new Set());
  const inputs = useRef<Partial<Record<Key, HTMLInputElement | null>>>({});
  useWarehouseReset(warehouseId, draft.saved, () => {
    setTyped((current) => ({ ...current, stock: undefined }));
    setBefore((current) => ({ ...current, stock: undefined }));
    setLeft((current) => new Set([...current].filter((key) => key !== "stock")));
  });
  const refs = targets.map((view) => view.row.ref);
  const format = (key: Key) => (value: PanelValue) => key === "stock" ? String(value) : value === null ? "—" : formatCurrency(Number(value), currency, i18n.language);
  const title = all ? t("productEditor.panel.all") : tickedTitle(t, i18n.language, targets.map((view) => view.label));
  const marked = targets.map((view) => tableMarks[view.row.ref]).find(Boolean);
  const stoppedSave = useStoppedSave(focusMarks);
  const typedInvalid = (key: Key) => typed[key] !== undefined && typed[key]!.trim() !== "" && !parse(key, typed[key]!).ok;
  useReportInvalid(keys.some(typedInvalid), typedInvalid("stock"), onInvalid);

  const restore = (key: Key, values: ReadonlyMap<string, PanelValue>) =>
    edit((current) => [...values].reduce((draft, [ref, value]) => setRow(draft, ref, { [key]: value } as RowPatch), current));
  function change(key: Key, text: string) {
    const values = before[key] ?? new Map(targets.map((view) => [view.row.ref, view.row[key]]));
    setBefore({ ...before, [key]: values });
    setTyped({ ...typed, [key]: text });
    const parsed = text.trim() === "" ? null : parse(key, text);
    if (parsed?.ok) edit((current) => applyBulk(current, refs, { [key]: parsed.value } as RowPatch).draft);
    else restore(key, values);
  }
  function undo(key: Key) {
    const values = before[key];
    if (values) restore(key, values);
    setTyped({ ...typed, [key]: undefined });
    setBefore({ ...before, [key]: undefined });
    inputs.current[key]?.focus();
  }
  const stockHelp = stockField?.help(null);
  const field = (key: Key, text: string) => {
    const id = `panel-${key}`;
    const groups = groupValues(targets, (row: EditorRow) => row[key]);
    const mixed = groups.length > 1;
    const entry = typed[key];
    const shown = entry ?? (mixed ? "" : key === "stock" ? String(groups[0]?.value ?? "") : money(groups[0]?.value as number | null));
    const parsed = entry === undefined || entry.trim() === "" ? null : parse(key, entry);
    const previous = before[key];
    const previousGroups = previous ? groupValues(targets, (row) => previous.get(row.ref) ?? null) : [];
    const error = (left.has(key) || stoppedSave) && parsed && !parsed.ok ? invalidText(t, key)
      : key === "salePrice" && marked ? t("volumePrices.tableMark", { minQuantity: marked.minQuantity, amount: formatCurrency(marked.minimum, currency, i18n.language) }) : undefined;
    const help = parsed?.ok && previousGroups.length > 1
      ? <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground"><span>{replacesText(t, i18n.language, previousGroups, format(key))}</span>
        <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => undo(key)}>{t("productEditor.undo")}</Button></p>
      : mixed && entry === undefined ? <FieldDescription>{valuesText(t, groups, format(key))}</FieldDescription> : null;
    return <PanelField id={id} label={text} error={error} help={help}>
      <Input ref={(element) => { inputs.current[key] = element; }} id={id} value={shown} placeholder={mixed ? t("productEditor.panel.several") : undefined} disabled={disabled || (key === "stock" && stockField?.readOnly)}
        onChange={(event) => change(key, event.target.value)} onBlur={() => setLeft(new Set([...left, key]))}
        aria-invalid={Boolean(error) || undefined} aria-describedby={describedBy(error && `${id}-error`, key === "stock" && stockHelp && stockHelpId)} data-tier-mark={key === "salePrice" && marked ? "" : undefined} {...inputProps[key]} />
    </PanelField>;
  };
  return <div className="grid gap-4">
    <div className="grid gap-1">
      <h3 ref={titleRef} tabIndex={-1} className="text-base font-semibold rounded-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">{title}</h3>
      <p className="text-sm text-muted-foreground">{t("productEditor.panel.appliesTo", { count: targets.length })}</p>
      <p aria-live="polite" className="sr-only">{all ? t("productEditor.panel.editingAll") : t("productEditor.panel.editingMany", { count: targets.length })}</p>
    </div>
    <PanelPhoto targets={targets} field={photoField} editable={!disabled} onApply={(photoId) => edit((current) => applyBulk(current, refs, { photoId }).draft)} />
    <div className={fieldsGrid}>
      {field("salePrice", `${t("productEditor.salePrice")} (${currency})`)}
      {field("purchasePrice", `${t("productEditor.purchasePrice")} (${currency})`)}
      {field("stock", stockField?.label ?? t("productEditor.stock"))}
      {stockHelp && <StockHelp text={stockHelp} />}
      <PanelField id="panel-sku" label={t("productEditor.sku")}>
        <Input id="panel-sku" value="" disabled placeholder={t("productEditor.panel.skuPerVariant")} />
      </PanelField>
    </div>
  </div>;
}

/** «Foto»: the shared photo (or an empty square), **Elegir foto** or **Cambiar foto** with **Quitar**, and how several variants stand. */
function PanelPhoto({ targets, field, editable, onApply }: Readonly<{ targets: readonly RowView[]; field: PhotoField; editable: boolean; onApply: (photoId: string | null) => void }>) {
  const { t, i18n } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const ids = new Set(targets.map((view) => view.row.photoId));
  const photo = rowPhoto(field, ids.size === 1 ? targets[0]?.row.photoId ?? null : null);
  const anyPhoto = targets.some((view) => view.row.photoId !== null);
  const note = !editable && targets.length === 1 ? t("productEditor.panel.inactivePhoto") : targets.length > 1 ? photoNote(t, i18n.language, targets) : null;
  return <div className="flex flex-wrap items-center gap-3">
    <span className="text-sm font-medium">{t("productEditor.panel.photo")}</span>
    {photo.kind === "photo"
      ? <ProductImage url={photo.url} alt="" className={`size-12 rounded border border-border object-cover${photo.marked ? " opacity-40" : ""}`} />
      : <span aria-hidden="true" className="size-12 rounded border border-dashed border-muted-foreground/50" />}
    {editable && <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => setChoosing(true)}>{anyPhoto ? t("productEditor.panel.changePhoto") : t("productEditor.panel.choosePhoto")}</Button>
      {anyPhoto && <Button type="button" variant="ghost" size="sm" onClick={() => onApply(null)}>{t("productEditor.panel.removePhoto")}</Button>}
    </div>}
    {note && <p className="basis-full text-sm text-muted-foreground">{note}</p>}
    {choosing && <VariantPhotoChooser rows={targets.map((view) => view.row)} label={targets[0]?.label ?? ""} field={field} onApply={onApply} onClose={() => setChoosing(false)} />}
  </div>;
}
