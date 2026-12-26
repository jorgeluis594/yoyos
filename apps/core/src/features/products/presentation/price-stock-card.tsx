import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher } from "react-router";
import type { TFunction } from "i18next";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { FieldError } from "@core/app/components/ui/field";
import { formatCurrency } from "@core/app/format-currency";
import { productOptionLimits } from "@shared/contracts/products";
import type { PhotoField } from "@shared/product-photos";
import {
  addCombination, moveOption, removeOption, removeValue, uncreatedCombinations, uncreatedCount, undoRemoveOption, undoRemoveRow, undoRemoveValue,
  variantCounter, type Edit, type EditorDraft, type EditorOption,
} from "@shared/product-variants";
import { rowPhoto, showsRowPhotos, type RowPhoto } from "@shared/variant-photos";
import { applyOptionBuffer, bufferFromOption, newOptionBuffer, optionIssues, type OptionBuffer } from "@core/src/features/products/presentation/option-buffer";
import { OptionEditor } from "@core/src/features/products/presentation/option-editor";
import { rowViews, stockTotal, type FeedbackTargets, type RowView, type StockField, type TierConflict } from "@core/src/features/products/presentation/product-editor-model";
import { ReorderHandle, useReorder } from "@core/src/features/products/presentation/reorder";
import { variantFetcherKey, type VariantActionsConfig } from "@core/src/features/products/presentation/variant-actions";
import { ViewMovementsLink } from "@core/src/features/products/presentation/stock-movements-link";
import { VariantPanel } from "@core/src/features/products/presentation/variant-panel";
import { allSelection, currentSelection, isSelectable, panelTargets, selectionKey, toggleTick, type Selection } from "@core/src/features/products/presentation/variant-panel-model";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";

type Props = Readonly<{
  draft: EditorDraft;
  setDraft: (update: (draft: EditorDraft) => EditorDraft) => void;
  currency: string;
  originalNames: Readonly<Record<string, string>>;
  /** The «Fotos» field as the form has it now: the chooser offers its uploaded photos and the rows show the chosen one. */
  photoField: PhotoField;
  /** Reloads the saved product, offered on a row whose chosen photo core refused. */
  onReload?: () => void;
  /** Status, deletion and label of a saved variant; without it a saved variant has no actions. */
  actions?: VariantActionsConfig;
  targets: FeedbackTargets;
  /** Rows whose pending price is not above their first tier, marked after a stopped save. */
  tableMarks: Readonly<Record<string, TierConflict>>;
  /** Changes on each stopped save: the first marked row opens and its price takes the focus. */
  focusMarks: number;
  /** The open panel holds text that is not applied to the draft, and whether the stock is among it (reported by the panel). */
  onPanelInvalid: (invalid: boolean, stock: boolean) => void;
  /** Applies a buffer for an option that is not in the draft yet. The form syncs its own fields into the draft first. */
  commitOption: (buffer: OptionBuffer) => Edit;
  /** Back to a product without options, with the values the form had before the first one. */
  onClearOptions: () => void;
  /** True while an option editor is open: what is typed there reaches the product only with its «Listo». */
  onEditingChange: (editing: "new" | "saved" | null) => void;
  /** The four fields and volume prices of a product without options. */
  simpleFields: ReactNode;
  disabled: boolean;
  /** With several warehouses: the selector, above the list of variants, and how the stock fields read. */
  warehousePicker?: ReactNode;
  stockField?: StockField;
  /** Whose counts the rows show; the panel drops what it holds of the previous one. */
  warehouseId?: string | null;
}>;

const { options: maxOptions, variants: maxVariants } = productOptionLimits;
const itemClass = "py-3 first:pt-0 last:pb-0";
/** Below this card width the list and the panel stack in one column. */
const narrowWidth = 576;
type FocusTarget = "title" | "invalid" | "mark";

/** «Precio y stock»: the four fields of a product without options, or its options, the variant list and the panel that edits the selection. */
export function PriceStockCard({ draft, setDraft, currency, originalNames, photoField, onReload, actions, targets, tableMarks, focusMarks, onPanelInvalid, commitOption, onClearOptions, onEditingChange, simpleFields, disabled, warehousePicker, stockField, warehouseId = null }: Props) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState<OptionBuffer | null>(null);
  const [panelInvalid, setPanelInvalid] = useState(false);
  const editingKind = editing === null ? null : editing.isNew ? "new" : "saved";
  useEffect(() => { onEditingChange(editingKind); }, [editingKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const [notices, setNotices] = useState<Readonly<Record<string, string>>>({});
  const [valueNotices, setValueNotices] = useState<Readonly<Record<string, string>>>({});
  const [selection, setSelection] = useState<Selection>(allSelection);
  const [focusRequest, setFocusRequest] = useState<Readonly<{ target: FocusTarget; count: number }> | null>(null);
  const handledFocus = useRef(0);
  const requestFocus = (target: FocusTarget) => setFocusRequest((last) => ({ target, count: (last?.count ?? 0) + 1 }));
  const [seenRows, setSeenRows] = useState(targets.rows);
  const [seenMarks, setSeenMarks] = useState(focusMarks);
  const [confirmClear, setConfirmClear] = useState(false);
  const [uncreatedOpen, setUncreatedOpen] = useState(false);
  const [uncreatedLimit, setUncreatedLimit] = useState(50);
  const [narrow, setNarrow] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  const optionIds = draft.options.map((option) => option.id);
  const reorder = useReorder(optionIds, (id, to) => setDraft((current) => moveOption(current, id, to)));
  const views = rowViews(draft);
  const hasOptions = draft.options.length > 0;
  const liveOptions = draft.options.filter((option) => !option.marked);
  const current = currentSelection(views, selection);
  const panelViews = panelTargets(views, current);
  const selectableCount = views.filter(isSelectable).length;
  const tickedCount = current.kind === "ticked" ? current.refs.length : 0;
  const locked = editing !== null || disabled;
  // While a status change or deletion is on its way, the panel that sent it stays open to adopt the answer.
  const answering = useFetcher({ key: variantFetcherKey }).state !== "idle";
  const listLocked = locked || answering;
  const key = selectionKey(current);

  useEffect(() => {
    const element = card.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => setNarrow((entry?.contentRect.width ?? narrowWidth) < narrowWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // After a rejected save the first failing row opens, so the general notice leads to its marked field.
  if (seenRows !== targets.rows) {
    setSeenRows(targets.rows);
    const first = views.find((view) => targets.rows[view.row.ref]);
    if (first) { setSelection({ kind: "one", ref: first.row.ref }); requestFocus("invalid"); }
  }
  // A save stopped by a volume price: the first marked row opens with its price focused; a save stopped by invalid panel text stays on that panel.
  if (seenMarks !== focusMarks) {
    setSeenMarks(focusMarks);
    const first = panelInvalid ? undefined : views.find((view) => tableMarks[view.row.ref]);
    if (first) setSelection({ kind: "one", ref: first.row.ref });
    requestFocus("mark");
  }

  useEffect(() => {
    if (!focusRequest || handledFocus.current === focusRequest.count) return;
    handledFocus.current = focusRequest.count;
    const root = panel.current;
    const field = focusRequest.target === "mark" ? root?.querySelector<HTMLElement>("[data-tier-mark], [aria-invalid=true]") : focusRequest.target === "invalid" ? root?.querySelector<HTMLElement>("[aria-invalid=true]") : null;
    (field ?? title.current)?.focus({ preventScroll: true });
    (field ?? title.current)?.scrollIntoView?.({ block: "center" });
  }, [focusRequest]);

  const sync = (edit: Edit, onFail?: (code: string) => void) => {
    if (edit.success) setDraft(() => edit.data);
    else onFail?.(edit.error.code);
    return edit.success;
  };
  function done() {
    if (!editing) return;
    const applied = editing.isNew ? commitOption(editing) : applyOptionBuffer(draft, editing);
    if (sync(applied)) setEditing(null);
  }
  function remove(buffer: OptionBuffer) {
    if (buffer.isNew) return setEditing(null);
    if (!draft.saved && liveOptions.length === 1) return setConfirmClear(true);
    const edit = removeOption(draft, buffer.optionId);
    if (sync(edit, (code) => setNotices({ [buffer.optionId]: code === "OPTION_HAS_SEVERAL_VALUES"
      ? t("productEditor.optionSeveralValues", { name: buffer.name }) : t("productEditor.optionLastInactive") }))) setEditing(null);
  }
  function removeFromEditor(valueId: string) {
    const name = draft.options.flatMap((option) => option.values).find((value) => value.id === valueId)?.name ?? "";
    const result = removeValue(draft, valueId);
    sync(result, (code) => setValueNotices({ [valueId]: code === "VALUE_FOR_EXISTING_VARIANTS"
      ? t("productEditor.valueForExistingKept", { name })
      : t("productEditor.valueBlocked", { name, count: !result.success && result.error.blocked ? result.error.blocked : 1 }) }));
  }
  const edit = (change: (current: EditorDraft) => EditorDraft) => setDraft(change);
  function openRow(ref: string) {
    const open = current.kind === "one" && current.ref === ref;
    setSelection(open ? allSelection : { kind: "one", ref });
    if (!open) requestFocus("title");
  }
  function headToggle() {
    setSelection(tickedCount > 0 ? allSelection : { kind: "ticked", refs: views.filter(isSelectable).map((view) => view.row.ref) });
  }

  const optionSummary = (option: EditorOption, index: number) => {
    const live = option.values.filter((value) => !value.marked);
    const kept = live.find((value) => value.id === option.valueForExistingVariants) ?? live[0];
    return <li key={option.id} {...reorder.itemProps(option.id)} className={`grid gap-2 ${itemClass}`}>
      <div className="flex flex-wrap items-center gap-2">
        <ReorderHandle id={option.id} name={option.name} position={index + 1} total={draft.options.length} onMove={reorder.move} announce={reorder.announce} dragProps={reorder.handleProps(option.id)} />
        <strong className={option.marked ? "line-through" : undefined}>{option.name}</strong>
        <ul className="flex flex-wrap gap-1.5" aria-label={option.name}>
          {option.values.map((value) => <li key={value.id}><Badge variant={value.marked ? "warning" : "outline"} className={value.marked ? "line-through" : undefined}>{value.name}</Badge></li>)}
        </ul>
        {!option.marked && <Button type="button" variant="outline" size="sm" className="min-h-11 @[36rem]:min-h-8" disabled={disabled} onClick={() => setEditing(bufferFromOption(option))}>{t("productEditor.edit")}<span className="sr-only"> {option.name}</span></Button>}
      </div>
      {option.marked && <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span>{option.saved ? t("productEditor.optionRemovedSaved", { name: option.name, value: kept?.name ?? "" }) : t("productEditor.optionRemovedNew", { name: option.name, value: kept?.name ?? "" })}</span>
        <Button type="button" variant="link" size="sm" onClick={() => edit((draftNow) => undoRemoveOption(draftNow, option.id))}>{t("productEditor.undo")}</Button>
      </p>}
      {option.values.filter((value) => value.marked).map((value) => {
        const count = draft.rows.filter((row) => row.id !== null && row.combination[option.id] === value.id).length;
        return <p key={value.id} className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span><s>{value.name}</s> · {value.saved ? t("productEditor.valueRemovedSaved", { name: value.name, count }) : t("productEditor.valueRemovedNew", { name: value.name })}</span>
          <Button type="button" variant="link" size="sm" onClick={() => edit((draftNow) => undoRemoveValue(draftNow, value.id))}>{t("productEditor.undo")}</Button>
          {targets.blockedValues.has(value.id) && <FieldError>{t("productEditor.valueBlockedNow", { name: value.name })}</FieldError>}
        </p>;
      })}
      {targets.options[option.id] && <FieldError>{targets.options[option.id]}</FieldError>}
    </li>;
  };

  const money = (amount: number) => formatCurrency(amount, currency, i18n.language);
  const withPhotos = showsRowPhotos(photoField);
  const tagText = (view: RowView) => {
    // On a product being created every row is new, so «Nueva» would say nothing.
    if (!view.tag || (view.tag === "new" && !draft.saved)) return null;
    return { new: t("productEditor.tagNew"), inactive: t("productEditor.tagInactive"), removed: t("productEditor.tagRemoved"), deleted: t("productEditor.tagDeleted") }[view.tag];
  };
  const panelElement = <div ref={panel} key={key} className="@container">
    <VariantPanel warehouseId={warehouseId} stockField={stockField} draft={draft} edit={edit} selection={tickedCount > 0 && tickedCount === selectableCount ? allSelection : current} targets={panelViews} currency={currency} photoField={photoField} cells={targets.cells} tableMarks={tableMarks}
      actions={actions} disabled={locked} titleRef={title} onInvalid={(invalid, stock) => { setPanelInvalid(invalid); onPanelInvalid(invalid, stock); }} focusMarks={focusMarks} onRemoved={() => setSelection(allSelection)} />
  </div>;

  const rowItem = (view: RowView) => {
    const { row, label, removal } = view;
    const open = current.kind === "one" && current.ref === row.ref;
    const ticked = current.kind === "ticked" && current.refs.includes(row.ref);
    const inactive = row.status !== "active";
    const saved = draft.saved && row.original && row.original.salePrice !== row.salePrice ? row.original.salePrice : null;
    const stock = row.stock === 0 ? t("productEditor.panel.soldOut") : t("productEditor.panel.inStock", { count: row.stock });
    const photo = rowPhoto(photoField, row.photoId);
    const tag = tagText(view);
    const name = [t("productEditor.openRow", { label }), withPhotos ? photoSummary(t, photo) : null,
      saved === null ? money(row.salePrice) : `${money(row.salePrice)}, ${t("productEditor.panel.before", { amount: money(saved) })}`, stock, tag?.toLowerCase()].filter(Boolean).join(", ");
    const error = targets.rows[row.ref];
    const content = <>
      {withPhotos && <RowThumb key={photo.kind === "photo" ? photo.url : "none"} photo={photo} struck={removal !== null} />}
      <span className={`grid min-w-0 gap-0.5${inactive || removal ? " text-muted-foreground" : ""}`}>
        <span className="flex flex-wrap items-center gap-2"><span className={`break-words font-medium${removal ? " line-through" : ""}`}>{label}</span>{tag && <Badge variant="outline">{tag}</Badge>}</span>
        <span className="text-sm text-muted-foreground">{saved !== null && <><s>{money(saved)}</s> <strong className="text-foreground">{money(row.salePrice)}</strong></>}{saved === null && money(row.salePrice)} · {stock}</span>
      </span>
    </>;
    return <li key={row.ref} data-row-error={error ? "" : undefined} data-removal={removal ?? undefined} className="grid gap-1">
      <div className={`flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5${open || ticked ? " bg-accent" : ""}`}>
        <Checkbox aria-label={t("productEditor.selectRow", { label })} disabled={!isSelectable(view) || listLocked} checked={ticked} onCheckedChange={(checked) => setSelection(toggleTick(current, row.ref, checked === true))} />
        {removal === null
          ? <button type="button" aria-label={name} aria-current={open || undefined} disabled={listLocked} onClick={() => openRow(row.ref)} className="flex min-w-0 flex-1 items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed">{content}</button>
          : <span className="flex min-w-0 flex-1 items-center gap-2">{content}</span>}
        {removal === "self" && <Button type="button" variant="link" size="sm" onClick={() => edit((draftNow) => undoRemoveRow(draftNow, row.ref))}>{t("productEditor.undo")}</Button>}
      </div>
      {error && <FieldError className="px-2">{error}</FieldError>}
      {targets.photoGone.has(row.ref) && onReload && <div className="px-2"><Button type="button" variant="outline" size="sm" onClick={onReload}>{t("productEditor.reload")}</Button></div>}
      {narrow && open && <div className="rounded-md border border-border p-3">{panelElement}</div>}
    </li>;
  };

  const uncreated = draft.saved && hasOptions ? uncreatedCount(draft) : 0;
  const page = uncreatedOpen ? uncreatedCombinations(draft, { offset: 0, limit: uncreatedLimit }) : null;
  const limitReached = variantCounter(draft).count >= maxVariants;
  const single = uncreated === 1 ? uncreatedCombinations(draft, { limit: 1 }).items[0] : null;
  function addUncreated(combination: Readonly<Record<string, string>>) {
    const next = addCombination(draft, combination);
    if (!next.success) return;
    setDraft(() => next.data);
    const added = next.data.rows[next.data.rows.length - 1];
    if (added) { setSelection({ kind: "one", ref: added.ref }); requestFocus("title"); }
  }
  const headChecked = tickedCount === 0 ? false : tickedCount === selectableCount ? true : "indeterminate";
  const panelBesideList = !(narrow && current.kind === "one");

  return <section aria-labelledby="price-stock-heading">
    <div ref={card} className="@container">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <CardTitle id="price-stock-heading" className="text-base">{t("productEditor.panel.title")}</CardTitle>
          {!editing && (!hasOptions
            ? <Button type="button" variant="link" className="h-auto p-0" disabled={disabled} onClick={() => setEditing(newOptionBuffer(crypto.randomUUID()))}>{t("productEditor.addOptions")}</Button>
            : draft.options.length >= maxOptions
              ? <p className="text-sm text-muted-foreground">{t("productEditor.maxOptions", { count: maxOptions })}</p>
              : <Button type="button" variant="link" className="h-auto p-0" disabled={disabled} onClick={() => setEditing(newOptionBuffer(crypto.randomUUID()))}>{t("productEditor.addAnotherOption")}</Button>)}
        </CardHeader>
        <CardContent className="grid gap-4">
          {(hasOptions || editing) && <ul className="grid divide-y divide-border">
            {draft.options.map((option, index) => editing && editing.optionId === option.id
              ? <li key={option.id} className={itemClass}><OptionEditor draft={draft} buffer={editing} issues={optionIssues(draft, editing)} originalNames={originalNames} notice={notices[option.id] ?? targets.options[option.id]} valueNotices={{ ...valueNotices, ...targets.values }}
                  onChange={setEditing} onDone={done} onDelete={() => remove(editing)} onRemoveValue={removeFromEditor} onUndoValue={(id) => edit((draftNow) => undoRemoveValue(draftNow, id))} /></li>
              : optionSummary(option, index))}
            {editing?.isNew && <li className={itemClass}><OptionEditor draft={draft} buffer={editing} issues={optionIssues(draft, editing)} originalNames={originalNames} notice={undefined} valueNotices={{}}
              onChange={setEditing} onDone={done} onDelete={() => remove(editing)} onRemoveValue={() => undefined} onUndoValue={() => undefined} /></li>}
          </ul>}
          <p aria-live="polite" className="sr-only">{reorder.announcement}</p>
          {!hasOptions && simpleFields}
          {!hasOptions && draft.saved && draft.rows[0]?.id && <ViewMovementsLink variantId={draft.rows[0].id} />}
          {hasOptions && <div className={`grid border-t border-border pt-4 ${narrow ? "gap-4" : "grid-cols-[14rem_minmax(0,1fr)]"}`}>
            <div className={`grid content-start gap-2${narrow ? "" : " pr-4"}`}>
              {warehousePicker}
              <div className="flex min-h-11 items-center gap-2 border-b border-border px-2 pb-2">
                <Checkbox aria-label={t("productEditor.panel.all")} disabled={listLocked || selectableCount === 0} checked={headChecked} onCheckedChange={headToggle} />
                <span className="text-sm font-medium">{tickedCount > 0 && tickedCount < selectableCount ? t("productEditor.selected", { count: tickedCount }) : t("productEditor.panel.allCount", { count: selectableCount })}</span>
              </div>
              <ul className="grid gap-1">{views.map(rowItem)}</ul>
              <div className="flex items-center justify-between rounded-md bg-muted px-2 py-2 text-sm font-medium">
                <span>{stockField?.label ?? t("productEditor.stockTotal")}</span><span>{stockTotal(draft) ?? "—"}</span>
              </div>
              {uncreated > 0 && <div className="grid gap-2 px-2 text-sm">
                {single ? <p className="flex flex-wrap items-center gap-2">{t("productEditor.uncreatedOne", { count: 1, label: single.label })}
                    <Button type="button" size="sm" variant="outline" disabled={limitReached || listLocked} aria-label={t("productEditor.addNamed", { label: single.label })} onClick={() => addUncreated(single.combination)}>{t("productEditor.add")}</Button>
                    {limitReached && <span>{t("productEditor.limitReached", { count: maxVariants })}</span>}</p>
                  : <p className="flex flex-wrap items-center gap-2">{t("productEditor.uncreatedMany", { count: uncreated })}
                    <Button type="button" size="sm" variant="outline" aria-expanded={uncreatedOpen} onClick={() => setUncreatedOpen((open) => !open)}>{uncreatedOpen ? t("productEditor.hide") : t("productEditor.show")}</Button></p>}
                {page && !single && <ul className="grid gap-1">{page.items.map((item) => <li key={item.label} className="flex items-center gap-2">
                  <span>{item.label}</span>
                  <Button type="button" size="sm" variant="outline" disabled={limitReached || listLocked} aria-label={t("productEditor.addNamed", { label: item.label })} onClick={() => addUncreated(item.combination)}>{t("productEditor.add")}</Button></li>)}
                  {page.hasMore && <li><Button type="button" size="sm" variant="ghost" onClick={() => setUncreatedLimit((limit) => limit + 50)}>{t("productEditor.showMore")}</Button></li>}
                  {limitReached && <li>{t("productEditor.limitReached", { count: maxVariants })}</li>}</ul>}
              </div>}
            </div>
            {panelBesideList && <div className={narrow ? "border-t border-border pt-4" : "border-l border-border pl-4"}>{panelElement}</div>}
          </div>}
          {draft.saved && hasOptions && selectableCount === 0 && current.kind !== "one" && <Alert variant="warning"><AlertDescription>{t("productEditor.noActive")}</AlertDescription></Alert>}
        </CardContent>
      </Card>
    </div>
    {confirmClear && <ConfirmDialog title={t("productEditor.clearTitle")} description={t("productEditor.clearDescription", { count: views.filter((view) => view.removal === null).length })}
      confirm={t("productEditor.clearConfirm")} cancel={t("productEditor.clearKeep")}
      onConfirm={() => { setConfirmClear(false); setEditing(null); setSelection(allSelection); onClearOptions(); }} onCancel={() => setConfirmClear(false)} />}
  </section>;
}

/** «foto 2 de 5», with what the field will do to that photo, or «sin foto elegida». */
function photoSummary(t: TFunction, photo: RowPhoto): string {
  if (photo.kind === "none") return t("productEditor.variantPhoto.noneChosen");
  const state = photo.marked === "remove" ? t("productPhotos.nameState.markSaved") : photo.marked === "discard" ? t("productPhotos.nameState.markNew") : "";
  return [t("productEditor.variantPhoto.at", { position: photo.number, total: photo.total }), state].filter(Boolean).join(", ");
}

/** The 32 px square of a row: its chosen photo (dimmed when the field marks it), or a dashed empty square; a row marked for removal dims it and crosses it out like its label. */
function RowThumb({ photo, struck }: Readonly<{ photo: RowPhoto; struck: boolean }>) {
  const [failed, setFailed] = useState(false);
  const strike = struck && <span aria-hidden="true" className="absolute inset-0 m-auto h-px w-full rotate-45 bg-foreground" />;
  if (photo.kind === "none") return <span aria-hidden="true" data-row-photo="none" data-struck={struck || undefined} className={`relative size-8 shrink-0 overflow-hidden rounded border border-dashed border-muted-foreground/50${struck ? " opacity-40" : ""}`}>{strike}</span>;
  return <span aria-hidden="true" data-row-photo="photo" data-struck={struck || undefined} className="relative size-8 shrink-0 overflow-hidden rounded border border-border bg-muted">
    {!failed && <ProductImage url={photo.url} alt="" loading="lazy" decoding="async" onFailed={() => setFailed(true)} className={`size-8 object-cover${photo.marked || struck ? " opacity-40" : ""}`} />}
    {strike}
  </span>;
}
