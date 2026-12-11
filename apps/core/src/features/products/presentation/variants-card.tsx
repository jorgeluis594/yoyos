import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Trash2 } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { FieldError } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@core/app/components/ui/table";
import { productOptionLimits, type ProductDetailResponse } from "@shared/contracts/products";

type Product = ProductDetailResponse["product"];
import {
  addCombination, applyBulk, copiedStockNotice, hiddenSelectedCount, inactiveSourceCount, isChipActive, moveOption, removeOption, removeRow, removeValue,
  setRow, toggleAll, toggleChip, uncreatedCombinations, uncreatedCount, undoRemoveOption, undoRemoveRow, undoRemoveValue,
  variantCounter, type Edit, type EditorDraft, type EditorOption, type RowPatch,
} from "@shared/product-variants";
import { applyOptionBuffer, bufferFromOption, newOptionBuffer, optionIssues, type OptionBuffer } from "@core/src/features/products/presentation/option-buffer";
import { OptionEditor, type OptionPhotos } from "@core/src/features/products/presentation/option-editor";
import { rowViews, stockTotal, type FeedbackTargets, type RowView, type TierConflict } from "@core/src/features/products/presentation/product-editor-model";
import { ReorderHandle, useReorder } from "@core/src/features/products/presentation/reorder";
import { formatCurrency } from "@core/app/format-currency";
import { BulkDialog, type BulkKind } from "@core/src/features/products/presentation/variant-dialogs";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import { RowDialog } from "@core/src/features/products/presentation/row-dialog";
import type { ValuePhotos } from "@core/src/features/products/presentation/use-value-photos";
import type { PhotoUploads } from "@core/src/features/products/presentation/use-photo-uploads";
import { VariantModal, type VariantModalProps } from "@core/src/features/products/presentation/variant-modal";
import { ValuePhotosDialog } from "@core/src/features/products/presentation/value-photos-dialog";

type Props = Readonly<{
  draft: EditorDraft;
  setDraft: (update: (draft: EditorDraft) => EditorDraft) => void;
  currency: string;
  originalNames: Readonly<Record<string, string>>;
  /** Edits a saved variant in a modal; without it saved rows are plain text. */
  variantModal?: VariantModalConfig;
  targets: FeedbackTargets;
  /** Rows whose pending price is not above their first tier, marked after a stopped save. */
  tableMarks?: Readonly<Record<string, TierConflict>>;
  /** Changes on each stopped save: focus goes to the first mark. */
  focusMarks?: number;
  /** The bulk sale price was applied: the form shows the table marks without waiting for a save. */
  onBulkPrice?: () => void;
  /** Applies a buffer for an option that is not in the draft yet. The form syncs its own fields into the draft first. */
  commitOption: (buffer: OptionBuffer) => Edit;
  /** Back to a product without options, with the values the form had before the first one. */
  onClearOptions: () => void;
  /** True while an option editor is open: what is typed there reaches the product only with its «Listo». */
  onEditingChange?: (editing: "new" | "saved" | null) => void;
  /** The photos of every value and the form's upload queue. */
  valuePhotos: ValuePhotos;
  uploads: PhotoUploads;
  /** A rejected save asks for this option to open with the focus on this value's photo button; a new `nonce` asks again. */
  openRequest?: Readonly<{ optionId: string; valueId: string; nonce: number }>;
}>;

/** What the form gives the card to open a saved variant: the modal's product, its action address and what happens after an answer. */
export type VariantModalConfig = Readonly<Pick<VariantModalProps, "product" | "pendingEdits" | "onReload"> & { onAnswered: (answered: Product, variantId: string, intent: "update" | "status" | "delete") => void; action: (variantId: string) => string }>;

const { options: maxOptions, variants: maxVariants } = productOptionLimits;
const noMarks: Readonly<Record<string, TierConflict>> = {};
const itemClass = "py-3 first:pt-0 last:pb-0";
const tagVariant = { new: "info", inactive: "secondary", removed: "warning", deleted: "destructive" } as const;

export function VariantsCard({ draft, setDraft, variantModal, currency, originalNames, targets, tableMarks = noMarks, focusMarks = 0, onBulkPrice, commitOption, onClearOptions, onEditingChange, valuePhotos, uploads, openRequest }: Props) {
  const { t, i18n } = useTranslation();
  const [editing, setEditing] = useState<OptionBuffer | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const editingKind = editing === null ? null : editing.isNew ? "new" : "saved";
  useEffect(() => { onEditingChange?.(editingKind); }, [editingKind]); // eslint-disable-line react-hooks/exhaustive-deps
  const [notices, setNotices] = useState<Readonly<Record<string, string>>>({});
  const [valueNotices, setValueNotices] = useState<Readonly<Record<string, string>>>({});
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [filter, setFilter] = useState<string | null>(null);
  const [bulk, setBulk] = useState<BulkKind | null>(null);
  const [rowRef, setRowRef] = useState<string | null>(null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [version, setVersion] = useState(0);
  const [uncreatedOpen, setUncreatedOpen] = useState(false);
  const [uncreatedLimit, setUncreatedLimit] = useState(50);
  // «Listo» was pressed while a value photo was uploading or failed: the editor keeps saying which value.
  const [photoAttempt, setPhotoAttempt] = useState(false);
  const [photosFor, setPhotosFor] = useState<string | null>(null);
  // Leaving the open option would drop value photo changes: the seller is asked first, and `run` is what she meant to do.
  const [discarding, setDiscarding] = useState<(() => void) | null>(null);
  const focusAfterOpen = useRef<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);

  // After a rejected save the first failing row takes the focus, so the general notice leads to it instead of staying at the foot of the form.
  useEffect(() => {
    const row = tableRef.current?.querySelector<HTMLElement>("tr[data-row-error]");
    const field = row?.querySelector<HTMLElement>("[aria-invalid=true]") ?? row?.querySelector<HTMLElement>("input, a, button");
    if (!row || !field) return;
    field.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: "center" });
  }, [targets.rows]);

  useEffect(() => {
    if (focusMarks === 0) return;
    const field = tableRef.current?.querySelector<HTMLElement>("[data-tier-mark]");
    field?.focus({ preventScroll: true });
    field?.scrollIntoView?.({ block: "center" });
  }, [focusMarks]);

  const optionIds = draft.options.map((option) => option.id);
  const reorder = useReorder(optionIds, (id, to) => setDraft((current) => moveOption(current, id, to)));
  const views = rowViews(draft);
  const liveViews = views.filter((view) => view.removal === null);
  const counter = variantCounter(draft);
  const liveOptions = draft.options.filter((option) => !option.marked);
  const visible = filter === null ? views : views.filter((view) => Object.values(view.row.combination).includes(filter));
  const selectedLive = liveViews.filter((view) => selected.includes(view.row.ref) && view.row.status === "active");
  const hidden = hiddenSelectedCount(draft, selected, filter);
  const selectableInView = liveViews.filter((view) => view.row.status === "active" && (filter === null || Object.values(view.row.combination).includes(filter)));
  const allActive = selectableInView.length > 0 && selectableInView.every((view) => selected.includes(view.row.ref));
  const stockNotice = copiedStockNotice(draft);
  const inactiveSources = inactiveSourceCount(draft);
  const noneActive = draft.saved && draft.options.length > 0 && !liveViews.some((view) => view.row.status === "active");
  const hasOptions = draft.options.length > 0;
  const sync = (edit: Edit, onFail?: (code: string) => void) => {
    if (edit.success) setDraft(() => edit.data);
    else onFail?.(edit.error.code);
    return edit.success;
  };

  function open(buffer: OptionBuffer) {
    valuePhotos.open();
    setPhotoAttempt(false);
    setEditing(buffer);
  }
  function closeEditor() {
    setEditing(null);
    setPhotoAttempt(false);
    setPhotosFor(null);
  }
  /** Opens another option's editor; the open one is dropped, after asking when it holds value photo changes. */
  function openOther(buffer: OptionBuffer) {
    if (editing && valuePhotos.hasWorkingChanges) return setDiscarding(() => () => { valuePhotos.discard(); open(buffer); });
    open(buffer);
  }
  /** Typed values that leave the buffer take their photos (and uploads) with them. */
  function changeBuffer(next: OptionBuffer) {
    if (editing) for (const value of editing.values) if (!next.values.some((candidate) => candidate.id === value.id)) valuePhotos.dropValue(value.id);
    setEditing(next);
  }
  function done() {
    if (!editing) return;
    // Every value counts, marked ones too: Deshacer could bring a marked value's unfinished photo back into the save.
    const blocker = valuePhotos.blocker(editing.values.map((value) => value.id));
    if (blocker) {
      setPhotoAttempt(true);
      cardRef.current?.querySelector<HTMLElement>(`[data-value-photo="${blocker.valueId}"]`)?.focus();
      return;
    }
    const applied = editing.isNew ? commitOption(editing) : applyOptionBuffer(draft, editing);
    if (sync(applied)) { valuePhotos.apply(); closeEditor(); }
  }
  function remove(buffer: OptionBuffer) {
    const dropped = () => { valuePhotos.discard(); closeEditor(); };
    if (buffer.isNew) return valuePhotos.hasWorkingChanges ? setDiscarding(() => dropped) : dropped();
    if (!draft.saved && liveOptions.length === 1) return setConfirmClear(true);
    // A refusal comes first: it asks nothing and keeps the editor, value photo changes included.
    const edit = removeOption(draft, buffer.optionId);
    if (!edit.success) return void sync(edit, (code) => setNotices({ [buffer.optionId]: code === "OPTION_HAS_SEVERAL_VALUES"
      ? t("productEditor.optionSeveralValues", { name: buffer.name }) : t("productEditor.optionLastInactive") }));
    const apply = () => { valuePhotos.discard(); sync(edit); closeEditor(); };
    if (valuePhotos.hasWorkingChanges) setDiscarding(() => apply);
    else apply();
  }
  function removeFromEditor(valueId: string) {
    const name = draft.options.flatMap((option) => option.values).find((value) => value.id === valueId)?.name ?? "";
    const result = removeValue(draft, valueId);
    sync(result, (code) => setValueNotices({ [valueId]: code === "VALUE_FOR_EXISTING_VARIANTS"
      ? t("productEditor.valueForExistingKept", { name })
      : t("productEditor.valueBlocked", { name, count: !result.success && result.error.blocked ? result.error.blocked : 1 }) }));
  }
  const edit = (change: (current: EditorDraft) => EditorDraft) => setDraft(change);

  // A rejected save names a value whose photos it refused: its option opens and the focus goes to the value's photo button.
  useEffect(() => {
    if (!openRequest) return;
    const option = draft.options.find((candidate) => candidate.id === openRequest.optionId);
    if (option && editing?.optionId !== option.id) open(bufferFromOption(option)); // eslint-disable-line react-hooks/set-state-in-effect -- the form asks from outside React state: an answer to a rejected save
    focusAfterOpen.current = openRequest.valueId;
  }, [openRequest?.nonce]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!focusAfterOpen.current || !editing) return;
    cardRef.current?.querySelector<HTMLElement>(`[data-value-photo="${focusAfterOpen.current}"]`)?.focus();
    focusAfterOpen.current = null;
  }, [editing]);
  const editRow = (ref: string, patch: RowPatch) => edit((current) => setRow(current, ref, patch));
  const input = (ref: string, key: "salePrice" | "stock", text: string) => editRow(ref, { [key]: text === "" ? 0 : Number(text) });
  function applyBulkPatch(patch: RowPatch) {
    edit((current) => applyBulk(current, selectedLive.map((view) => view.row.ref), patch).draft);
    if (patch.salePrice !== undefined) onBulkPrice?.();
    setVersion((current) => current + 1);
  }
  function removeSelected() {
    const refs = selectedLive.filter((view) => view.row.id === null).map((view) => view.row.ref);
    edit((current) => refs.reduce((draftNow, ref) => { const next = removeRow(draftNow, ref); return next.success ? next.data : draftNow; }, current));
    setSelected((current) => current.filter((ref) => !refs.includes(ref)));
  }
  const newSelected = selectedLive.filter((view) => view.row.id === null).length;

  const optionRemovedText = (option: EditorOption, value: string) => {
    const photos = option.values.some((candidate) => valuePhotos.hasPhotos(candidate.id));
    const key = option.saved ? (photos ? "productValuePhotos.optionRemovedSaved" : "productEditor.optionRemovedSaved") : (photos ? "productValuePhotos.optionRemovedNew" : "productEditor.optionRemovedNew");
    return t(key, { name: option.name, value });
  };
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
        {!option.marked && <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={() => openOther(bufferFromOption(option))}>{t("productEditor.edit")}<span className="sr-only"> {option.name}</span></Button>}
      </div>
      {option.marked && <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
        <span>{optionRemovedText(option, kept?.name ?? "")}</span>
        <Button type="button" variant="link" size="sm" onClick={() => edit((current) => undoRemoveOption(current, option.id))}>{t("productEditor.undo")}</Button>
      </p>}
      {option.values.filter((value) => value.marked).map((value) => {
        const count = draft.rows.filter((row) => row.id !== null && row.combination[option.id] === value.id).length;
        return <p key={value.id} className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
          <span><s>{value.name}</s> · {value.saved ? t("productEditor.valueRemovedSaved", { name: value.name, count }) : t("productEditor.valueRemovedNew", { name: value.name })}{valuePhotos.hasPhotos(value.id) && `. ${t("productValuePhotos.alsoPhotos")}`}</span>
          <Button type="button" variant="link" size="sm" onClick={() => edit((current) => undoRemoveValue(current, value.id))}>{t("productEditor.undo")}</Button>
          {(targets.blockedValues.has(value.id)) && <FieldError>{t("productEditor.valueBlockedNow", { name: value.name })}</FieldError>}
        </p>;
      })}
      {targets.options[option.id] && <FieldError>{targets.options[option.id]}</FieldError>}
    </li>;
  };

  const rowTag = (view: RowView) => view.tag && <Badge variant={tagVariant[view.tag]}>{{ new: t("productEditor.tagNew"), inactive: t("productEditor.tagInactive"), removed: t("productEditor.tagRemoved"), deleted: t("productEditor.tagDeleted") }[view.tag]}</Badge>;

  const tableRow = (view: RowView) => {
    const { row, label, removal } = view;
    const active = removal === null && row.status === "active";
    const error = targets.rows[row.ref];
    const mark = tableMarks[row.ref];
    const priceMessage = mark ? t("volumePrices.tableMark", { minQuantity: mark.minQuantity, amount: formatCurrency(mark.minimum, currency, i18n.language) }) : targets.cells[row.ref]?.salePrice;
    const cells = targets.cells[row.ref];
    const unsaved = row.id === null;
    const priceId = `price-error-${row.ref}`, stockId = `stock-error-${row.ref}`;
    return <TableRow key={row.ref} data-removal={removal ?? undefined} data-row-error={error ? "" : undefined}>
      <TableCell className="px-1"><Checkbox aria-label={t("productEditor.selectRow", { label })} disabled={!active} checked={active && selected.includes(row.ref)}
        onCheckedChange={(checked) => setSelected((current) => checked ? [...current, row.ref] : current.filter((ref) => ref !== row.ref))} /></TableCell>
      <TableCell className="whitespace-normal break-words">
        <div className="flex flex-wrap items-center gap-2">
          {unsaved && removal === null
            ? <Button type="button" variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => setRowRef(row.ref)}>{label}<span className="sr-only"> · {t("productEditor.openRow", { label })}</span></Button>
            : row.id !== null && removal === null && variantModal && !editing ? <Button type="button" variant="link" className="h-auto whitespace-normal p-0 text-left" aria-haspopup="dialog" onClick={() => setVariantId(row.id)}>{label}</Button>
            : <span className={removal ? "line-through" : undefined}>{label}</span>}
          {rowTag(view)}
          {removal === "self" && <Button type="button" variant="link" size="sm" onClick={() => edit((current) => undoRemoveRow(current, row.ref))}>{t("productEditor.undo")}</Button>}
        </div>
        {error && !cells && <FieldError>{error}</FieldError>}
      </TableCell>
      <TableCell className="whitespace-normal px-1 align-top">{active
        ? <Input key={`${row.ref}:${version}`} type="number" inputMode="decimal" step="0.01" min="0.01" defaultValue={row.salePrice.toFixed(2)} className="px-2" aria-label={t("productEditor.salePriceOf", { label })} data-tier-mark={mark ? "" : undefined} aria-invalid={Boolean(priceMessage) || undefined} aria-describedby={priceMessage ? priceId : undefined} onChange={(event) => input(row.ref, "salePrice", event.target.value)} />
        : <span>{row.salePrice.toFixed(2)}</span>}
        {priceMessage && <FieldError id={priceId} className="text-xs [overflow-wrap:anywhere]">{priceMessage}</FieldError>}</TableCell>
      <TableCell className="whitespace-normal px-1 align-top">{active
        ? <Input key={`${row.ref}:${version}`} type="number" inputMode="numeric" step="1" min="0" defaultValue={row.stock} className="px-2" aria-label={t("productEditor.stockOf", { label })} aria-invalid={Boolean(cells?.stock) || undefined} aria-describedby={cells?.stock ? stockId : undefined} onChange={(event) => input(row.ref, "stock", event.target.value)} />
        : <span>{row.stock}</span>}
        {cells?.stock && <FieldError id={stockId} className="text-xs [overflow-wrap:anywhere]">{cells.stock}</FieldError>}</TableCell>
      <TableCell className="px-1">{unsaved && removal === null &&
        <Button type="button" variant="ghost" size="icon" aria-label={t("productEditor.removeRow", { label })} onClick={() => edit((current) => { const next = removeRow(current, row.ref); return next.success ? next.data : current; })}><Trash2 aria-hidden="true" /></Button>}</TableCell>
    </TableRow>;
  };

  const uncreated = draft.saved && hasOptions ? uncreatedCount(draft) : 0;
  const page = uncreatedOpen ? uncreatedCombinations(draft, { offset: 0, limit: uncreatedLimit }) : null;
  const limitReached = counter.count >= maxVariants;
  const addUncreated = (combination: Readonly<Record<string, string>>) => edit((current) => { const next = addCombination(current, combination); return next.success ? next.data : current; });
  const single = uncreated === 1 ? uncreatedCombinations(draft, { limit: 1 }).items[0] : null;

  const optionPhotos: OptionPhotos = {
    fieldOf: (valueId) => valuePhotos.fieldOf(valueId), previews: uploads.previews, hasPhotos: valuePhotos.hasPhotos,
    blocker: photoAttempt && editing ? valuePhotos.blocker(editing.values.map((value) => value.id)) : null, onOpen: setPhotosFor,
  };

  return <section ref={cardRef} aria-labelledby="variants-heading">
    <Card>
      <CardHeader><CardTitle id="variants-heading" className="text-base">{t("productEditor.variants")}</CardTitle></CardHeader>
      <CardContent className="grid gap-4">
        {!hasOptions && !editing && <div className="grid gap-2">
          <div><Button type="button" variant="outline" onClick={() => open(newOptionBuffer(crypto.randomUUID()))}>{t("productEditor.addOptions")}</Button></div>
          <p className="text-sm text-muted-foreground">{t("productEditor.addOptionsHelp")}</p>
        </div>}
        {(hasOptions || editing) && <ul className={`grid divide-y divide-border${hasOptions && !editing ? " border-b border-border pb-4" : ""}`}>
          {draft.options.map((option, index) => editing && editing.optionId === option.id
            ? <li key={option.id} className={itemClass}><OptionEditor draft={draft} photos={optionPhotos} buffer={editing} issues={optionIssues(draft, editing)} originalNames={originalNames} notice={notices[option.id] ?? targets.options[option.id]} valueNotices={{ ...valueNotices, ...targets.values }}
                onChange={changeBuffer} onDone={done} onDelete={() => remove(editing)} onRemoveValue={removeFromEditor} onUndoValue={(id) => edit((current) => undoRemoveValue(current, id))} /></li>
            : optionSummary(option, index))}
          {editing?.isNew && <li className={itemClass}><OptionEditor draft={draft} photos={optionPhotos} buffer={editing} issues={optionIssues(draft, editing)} originalNames={originalNames} notice={undefined} valueNotices={{}}
            onChange={changeBuffer} onDone={done} onDelete={() => remove(editing)} onRemoveValue={() => undefined} onUndoValue={() => undefined} /></li>}
        </ul>}
        {hasOptions && !editing && (draft.options.length >= maxOptions
          ? <p className="text-sm text-muted-foreground">{t("productEditor.maxOptions", { count: maxOptions })}</p>
          : <div className="grid gap-1"><div><Button type="button" variant="outline" onClick={() => open(newOptionBuffer(crypto.randomUUID()))}>{t("productEditor.addAnotherOption")}</Button></div>
              <p className="text-sm text-muted-foreground">{t("productEditor.optionsHelp", { count: maxOptions })}</p></div>)}
        <p aria-live="polite" className="sr-only">{reorder.announcement}</p>
        {noneActive && <Alert variant="warning"><AlertDescription>{t("productEditor.noActive")}</AlertDescription></Alert>}
        {hasOptions && <section aria-labelledby="variants-table-heading" className="grid gap-4 border-t border-border pt-4">
          <div className="grid gap-1">
            <h4 id="variants-table-heading" className="text-sm font-semibold">{t("productEditor.variantsTable")}</h4>
            <p className="text-sm text-muted-foreground" aria-live="polite">{t("productEditor.counter", { count: counter.count, max: counter.maximum })}{counter.inactive > 0 && ` · ${t("productEditor.counterInactive", { count: counter.inactive })}`}</p>
          </div>
          {stockNotice !== null && <Alert variant="info"><AlertDescription>{t("productEditor.stockCopied", { count: stockNotice })}</AlertDescription></Alert>}
          {inactiveSources > 0 && <Alert variant="warning"><AlertDescription>{t("productEditor.inactiveSource", { count: inactiveSources })}</AlertDescription></Alert>}
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("productEditor.select")}>
            <span className="text-sm font-medium">{t("productEditor.select")}</span>
            <Chip active={allActive} onToggle={() => setSelected((current) => toggleAll(draft, current, filter))}>{t("productEditor.all")}</Chip>
            {liveOptions.flatMap((option) => option.values.filter((value) => !value.marked).map((value) => <Chip key={value.id} active={isChipActive(draft, selected, value.id, filter)} onToggle={() => setSelected((current) => toggleChip(draft, current, value.id, filter))}>{value.name}</Chip>))}
            <label className="ml-auto flex items-center gap-2 text-sm">{t("productEditor.filter")}
              <select className="h-8 rounded-md border border-input bg-background px-2 text-sm" value={filter ?? ""} onChange={(event) => setFilter(event.target.value || null)}>
                <option value="">{t("productEditor.filterAny")}</option>
                {liveOptions.flatMap((option) => option.values.filter((value) => !value.marked).map((value) => <option key={value.id} value={value.id}>{option.name}: {value.name}</option>))}
              </select>
            </label>
          </div>
          {selectedLive.length > 0 && <div role="toolbar" className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-2 text-sm">
            <span>{t("productEditor.selected", { count: selectedLive.length })}{hidden > 0 && ` (${t("productEditor.hiddenByFilter", { count: hidden })})`}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => setBulk("salePrice")}>{t("productEditor.editSalePrice")}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setBulk("stock")}>{t("productEditor.editStock")}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setBulk("purchasePrice")}>{t("productEditor.editPurchasePrice")}</Button>
            {newSelected > 0 && <Button type="button" size="sm" variant="outline" onClick={removeSelected}>{t("productEditor.remove")}</Button>}
            <Button type="button" size="sm" variant="ghost" onClick={() => setSelected([])}>{t("productEditor.clearSelection")}</Button>
          </div>}
          <div ref={tableRef}>
            <Table className="table-fixed">
              <TableHeader><TableRow>
                <TableHead className="w-9 px-1" />
                <TableHead>{t("productEditor.colVariant")}</TableHead>
                <TableHead className="w-24 whitespace-normal px-1 sm:w-32">{t("productEditor.colSalePrice")} ({currency})</TableHead>
                <TableHead className="w-20 whitespace-normal px-1 sm:w-24">{t("productEditor.colStock")}</TableHead>
                <TableHead className="w-9 px-1" />
              </TableRow></TableHeader>
              <TableBody>{visible.map(tableRow)}</TableBody>
              <TableFooter><TableRow><TableCell /><TableCell>{t("productEditor.stockTotal")}</TableCell><TableCell /><TableCell className="px-1">{stockTotal(draft) ?? "—"}</TableCell><TableCell /></TableRow></TableFooter>
            </Table>
          </div>
          {uncreated > 0 && <div className="grid gap-2 text-sm">
            {single ? <p className="flex flex-wrap items-center gap-2">{t("productEditor.uncreatedOne", { count: 1, label: single.label })}
                <Button type="button" size="sm" variant="outline" disabled={limitReached} aria-label={t("productEditor.addNamed", { label: single.label })} onClick={() => addUncreated(single.combination)}>{t("productEditor.add")}</Button>
                {limitReached && <span>{t("productEditor.limitReached", { count: maxVariants })}</span>}</p>
              : <p className="flex flex-wrap items-center gap-2">{t("productEditor.uncreatedMany", { count: uncreated })}
                <Button type="button" size="sm" variant="outline" aria-expanded={uncreatedOpen} onClick={() => setUncreatedOpen((current) => !current)}>{uncreatedOpen ? t("productEditor.hide") : t("productEditor.show")}</Button></p>}
            {page && !single && <ul className="grid gap-1">{page.items.map((item) => <li key={item.label} className="flex items-center gap-2">
              <span>{item.label}</span>
              <Button type="button" size="sm" variant="outline" disabled={limitReached} aria-label={t("productEditor.addNamed", { label: item.label })} onClick={() => addUncreated(item.combination)}>{t("productEditor.add")}</Button></li>)}
              {page.hasMore && <li><Button type="button" size="sm" variant="ghost" onClick={() => setUncreatedLimit((current) => current + 50)}>{t("productEditor.showMore")}</Button></li>}
              {limitReached && <li>{t("productEditor.limitReached", { count: maxVariants })}</li>}</ul>}
          </div>}
        </section>}
      </CardContent>
    </Card>
    {bulk && <BulkDialog kind={bulk} selected={selectedLive.length} hidden={hidden} onApply={applyBulkPatch} onClose={() => setBulk(null)} />}
    {rowRef && (() => {
      const view = views.find((candidate) => candidate.row.ref === rowRef);
      return view ? <RowDialog row={view.row} label={view.label} currency={currency}
        onDone={(patch) => { editRow(view.row.ref, patch); setVersion((current) => current + 1); }}
        onRemove={() => edit((current) => { const next = removeRow(current, view.row.ref); return next.success ? next.data : current; })}
        onClose={() => setRowRef(null)} /> : null;
    })()}
    {variantId && variantModal && (() => {
      const row = draft.rows.find((candidate) => candidate.id === variantId);
      return row ? <VariantModal product={variantModal.product} row={row} action={variantModal.action(variantId)} pendingEdits={variantModal.pendingEdits}
        onAnswered={(answered, intent) => { variantModal.onAnswered(answered, variantId, intent); setVersion((current) => current + 1); }} onReload={variantModal.onReload} onClose={() => setVariantId(null)} /> : null;
    })()}
    {photosFor && editing && <ValuePhotosDialog valueId={photosFor} name={editing.values.find((value) => value.id === photosFor)?.text ?? ""} store={valuePhotos.storeOf(photosFor)} uploads={uploads} onClose={() => setPhotosFor(null)} />}
    {discarding && <ConfirmDialog title={t("productEditor.discardTitle")} description={t("productEditor.discardDescription")} confirm={t("productEditor.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => { const run = discarding; setDiscarding(null); run(); }} onCancel={() => setDiscarding(null)} />}
    {confirmClear && <ConfirmDialog title={t("productEditor.clearTitle")} description={t("productEditor.clearDescription", { count: liveViews.length })}
      confirm={t("productEditor.clearConfirm")} cancel={t("productEditor.clearKeep")}
      onConfirm={() => { setConfirmClear(false); valuePhotos.discard(); closeEditor(); setSelected([]); onClearOptions(); }} onCancel={() => setConfirmClear(false)} />}
  </section>;
}

function Chip({ active, onToggle, children }: Readonly<{ active: boolean; onToggle: () => void; children: React.ReactNode }>) {
  return <Button type="button" size="sm" variant={active ? "default" : "outline"} aria-pressed={active} onClick={onToggle}>
    {active && <Check aria-hidden="true" data-icon="inline-start" />}{children}
  </Button>;
}
