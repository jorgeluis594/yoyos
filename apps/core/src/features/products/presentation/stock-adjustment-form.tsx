import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { Link, useBlocker, useNavigate } from "react-router";
import { Minus, Plus, Trash2 } from "lucide-react";
import { productStockByWarehouseResponseSchema } from "@shared/contracts/products";
import { stockAdjustmentLimits, stockAdjustmentResponseSchema, stockApiErrorSchema, type StockAdjustmentRequest } from "@shared/contracts/stock";
import { refusalOf } from "@core/app/lib/access-refusal";
import { jsonBody, RequestError, requestJson } from "@core/app/lib/request";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PageHeader } from "@core/app/components/ui/page-header";
import { SuccessToast } from "@core/app/components/ui/toast";
import { Textarea } from "@core/app/components/ui/textarea";
import { TextLink } from "@core/app/components/ui/text-link";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import {
  addRow, applyRejection, atLineLimit, buildRequest, firstBlockedRow, groupRows, removeRow, rowFromSearch, rowName, rowView, setQuantity, stepQuantity, touchRows, withWarehouseCounts,
  type AdjustmentRow, type Phase, type RowMarks,
} from "@core/src/features/products/presentation/stock-adjustment-model";
import { WarehouseSelect, type WarehouseOption } from "@core/src/features/products/presentation/warehouse-select";
import { issueText, markText, rejectionText } from "@core/src/features/products/presentation/stock-texts";
import { StockVariantCombobox } from "@core/src/features/products/presentation/stock-variant-combobox";

/** What the history shows as a toast when the form closes on save (it travels in the navigation state). */
export type StockToastState = Readonly<{ stockToast: Readonly<{ kind: "saved"; count: number } | { kind: "already_recorded" }> }>;

type Props = Readonly<{
  /** The history's address (localized), where the form returns on save and on cancel. */
  base: string;
  /** Rows the form opens with: the variant «Nuevo ajuste» was opened from. */
  initialRows?: readonly AdjustmentRow[];
  /** The warehouses the person adjusts; `null` with the feature off, when none is named. */
  warehouses?: readonly WarehouseOption[] | null;
  /** The one the form opens with; its rows already hold that warehouse's stock. */
  initialWarehouseId?: string | null;
}>;

type Notice = Readonly<{ text: string; id: number }>;

/** «Nuevo ajuste»: variants, signed quantities and a note, saved all or nothing. The adjustment's id is made when the form opens and travels on every retry. */
export function StockAdjustmentForm({ base, initialRows = [], warehouses = null, initialWarehouseId = null }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [adjustmentId] = useState(() => crypto.randomUUID());
  const [options, setOptions] = useState(warehouses);
  const [warehouseId, setWarehouseId] = useState(initialWarehouseId);
  // Without a chosen warehouse the variant the form was opened with waits: its stock is of no warehouse yet.
  const [pending, setPending] = useState<readonly AdjustmentRow[]>(warehouses && !initialWarehouseId ? initialRows : []);
  const [rows, setRows] = useState<readonly AdjustmentRow[]>(warehouses && !initialWarehouseId ? [] : initialRows);
  const [reading, setReading] = useState<"idle" | "busy" | "failed">("idle");
  const readCount = useRef(0);
  const [note, setNote] = useState("");
  const [marks, setMarks] = useState<RowMarks>({});
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const alert = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  const noticeCount = useRef(0);
  // Leaving the form lets a save finish: the callbacks of `mutate` do not run then, so a late answer touches no other screen.
  const adjust = useMutation({ mutationFn: (request: StockAdjustmentRequest) => requestJson("/api/stock/adjustments", stockAdjustmentResponseSchema, jsonBody("POST", request)) });

  const readStock = useMutation({ mutationFn: (productIds: readonly string[]) =>
    Promise.all(productIds.map((productId) => requestJson(`/api/products/${productId}/stock`, productStockByWarehouseResponseSchema))) });
  const locked = phase.kind !== "editing";
  const warehouseName = options?.find((option) => option.id === warehouseId)?.name;
  // The only warehouse of the person comes chosen and is not asked; one lost while adjusting leaves the others to choose from.
  const choosesWarehouse = warehouses !== null && warehouses.length > 1;
  const unchosen = options !== null && !warehouseId;
  const inDoubt = phase.kind === "in_doubt";
  const dirty = rows.length > 0;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { if (!leaving.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useEffect(() => { if (inDoubt) alert.current?.focus(); }, [inDoubt]);

  const tell = (text: string) => { noticeCount.current += 1; setNotice({ text, id: noticeCount.current }); setNoticeOpen(true); };

  function close(state: StockToastState) {
    leaving.current = true;
    void navigate(base, { state });
  }

  /** `fromDoubt`: the first send's fate is still unknown, so only a verdict about it ends the doubt. */
  function failed(error: Error, request: StockAdjustmentRequest, fromDoubt: boolean) {
    // A gateway answer (no stock error body) says nothing about the server's transaction.
    const refused = error instanceof RequestError ? stockApiErrorSchema.safeParse(error.body).data : undefined;
    const status = error instanceof RequestError ? error.status : undefined;
    if (status === 409 && refused?.code === "ADJUSTMENT_ALREADY_RECORDED") return close({ stockToast: { kind: "already_recorded" } });
    // The warehouse stopped being theirs: nothing was saved, the rows stay and another one is chosen.
    if (status === 409 && refused?.code === "WAREHOUSE_NOT_ALLOWED" && !fromDoubt) {
      setOptions((current) => current?.filter((option) => option.id !== request.warehouseId) ?? null);
      setWarehouseId(null);
      setPhase({ kind: "editing" });
      return tell(t("warehouseStock.lost"));
    }
    if (status === 422 && refused) {
      const rejection = applyRejection(rows, refused);
      setRows(rejection.rows);
      setMarks(rejection.marks);
      setPhase({ kind: "editing" });
      return tell(rejection.summary ? rejectionText(t, rejection.summary, warehouseName) : t("stock.notSaved"));
    }
    // Only a `fetch` that failed while offline never left: a time limit or an unreadable answer may have saved it.
    const notSent = status === 0 || (error instanceof TypeError && navigator.onLine === false);
    // The server said it did not save it, and a refusal of access comes before anything is stored.
    if (notSent || refused || refusalOf(error)) {
      setPhase(fromDoubt ? { kind: "in_doubt", request } : { kind: "editing" });
      return tell(t(notSent ? "stock.notSent" : "stock.notSaved"));
    }
    setPhase({ kind: "in_doubt", request });
    tell(t("stock.inDoubtToast"));
  }

  function submit(request: StockAdjustmentRequest, fromDoubt: boolean) {
    setPhase({ kind: "sending", request });
    adjust.mutate(request, {
      onSuccess: (saved) => close({ stockToast: { kind: "saved", count: saved.movements.length } }),
      onError: (error) => failed(error, request, fromDoubt),
    });
  }

  /** The rows stay; their current stock is read again from the warehouse chosen. */
  async function choose(next: string) {
    const sequence = ++readCount.current;
    const kept = rows.length > 0 ? rows : pending;
    setWarehouseId(next);
    setMarks({});
    if (kept.length === 0) return setReading("idle");
    setReading("busy");
    try {
      const answers = await readStock.mutateAsync([...new Set(kept.map((row) => row.productId))]);
      if (sequence !== readCount.current) return;
      const stockOf = new Map(answers.flatMap((answer) => answer.variants.map((variant) => [variant.variantId, variant.units.find((unit) => unit.warehouseId === next)?.quantity ?? 0] as const)));
      setRows((current) => withWarehouseCounts(current.length > 0 ? current : pending, stockOf));
      setPending([]);
      setReading("idle");
    } catch {
      if (sequence === readCount.current) setReading("failed");
    }
  }

  function save() {
    if (locked || reading !== "idle") return;
    if (options && !warehouseId) return tell(t("warehouseStock.choose"));
    const request = buildRequest(adjustmentId, rows, note, options ? warehouseId : null);
    if (!request) {
      setRows(touchRows(rows));
      tell(t("stock.reviewRows"));
      const blocked = firstBlockedRow(rows);
      if (blocked) document.getElementById(quantityId(blocked.variantId))?.focus();
      return;
    }
    setMarks({});
    submit(request, false);
  }

  const pickedIds = new Set(rows.map((row) => row.variantId));
  const limit = atLineLimit(rows);
  const groups = groupRows(rows);
  const rowError = (row: AdjustmentRow): string | null => {
    const mark = marks[row.variantId];
    if (mark) return markText(t, mark, row, warehouseName);
    const shown = rowView(row).shownIssue;
    return shown ? issueText(t, shown, row, warehouseName) : null;
  };

  return <section>
    <nav aria-label={t("stock.adjustmentTitle")} className="mb-2 text-sm text-muted-foreground">
      <TextLink asChild><Link to={base.replace(/\/stock-movements$/, "")}>{t("stock.breadcrumbProducts")}</Link></TextLink> › <TextLink asChild><Link to={base}>{t("stock.historyTitle")}</Link></TextLink> › <span aria-current="page">{t("stock.adjustmentTitle")}</span>
    </nav>
    <PageHeader>
      <PageHeader.Heading><PageHeader.Title>{t("stock.adjustmentTitle")}</PageHeader.Title></PageHeader.Heading>
      <PageHeader.Actions>
        <Button asChild variant="outline"><Link to={base}>{t("stock.cancel")}</Link></Button>
        {inDoubt
          ? <Button type="button" onClick={() => phase.kind === "in_doubt" && submit(phase.request, true)}>{t("stock.retry")}</Button>
          : <Button type="button" disabled={rows.length === 0 || locked || reading !== "idle"} aria-busy={locked || undefined} onClick={save}>{phase.kind === "sending" ? t("stock.saving") : t("stock.save")}</Button>}
      </PageHeader.Actions>
    </PageHeader>
    {inDoubt && <Alert ref={alert} tabIndex={-1} variant="warning" className="mt-4 outline-none"><AlertDescription>{t("stock.inDoubtAlert")}</AlertDescription></Alert>}
    <div className="mt-6 grid max-w-3xl gap-6">
      <div className={choosesWarehouse ? "grid items-start gap-6 sm:grid-cols-[15rem_minmax(0,1fr)] sm:gap-4" : "grid"}>
        {choosesWarehouse && <WarehouseSelect id="stock-warehouse" options={options ?? []} value={warehouseId} disabled={locked} onChange={(next) => void choose(next)} />}
        <StockVariantCombobox key={warehouseId ?? "none"} id="stock-add-variant" label={t("stock.addVariant")} mode="adjust" pickedIds={pickedIds} disabled={locked || limit || unchosen || reading !== "idle"}
          warehouseId={options ? warehouseId : null}
          hint={limit ? t("stock.limitReached", { max: stockAdjustmentLimits.lines }) : unchosen ? t("warehouseStock.chooseFirst") : undefined}
          onPick={(entry) => { setRows((current) => addRow(current, rowFromSearch(entry.product, entry.variant))); }} />
      </div>
      {reading === "failed" && warehouseId && <Alert variant="destructive"><AlertDescription className="flex flex-wrap items-center gap-3">{t("warehouseStock.readError")}
        <Button type="button" variant="outline" size="sm" onClick={() => void choose(warehouseId)}>{t("warehouseStock.retry")}</Button></AlertDescription></Alert>}
      {rows.length === 0
        ? <p className="text-sm text-muted-foreground">{t("stock.rowsEmpty")}</p>
        : <ul aria-label={t("stock.rowsHeading")} className="grid gap-4">
          {groups.map((group) => <li key={group.productId} className="grid gap-2 rounded-[var(--radius-card)] border border-border bg-card p-3">
            {group.hasOptions && <h2 className="text-base font-semibold">{group.productName}</h2>}
            <ul className="grid divide-y divide-border">
              {group.rows.map((row) => <VariantRow key={row.variantId} row={row} locked={locked} error={rowError(row)}
                onChange={(quantity) => { setRows((current) => setQuantity(current, row.variantId, quantity)); setMarks((current) => Object.fromEntries(Object.entries(current).filter(([variantId]) => variantId !== row.variantId))); }}
                onTouched={() => setRows((current) => touchRows(current, row.variantId))}
                onRemove={() => setRows((current) => removeRow(current, row.variantId))} />)}
            </ul>
          </li>)}
        </ul>}
      <Field>
        <FieldLabel htmlFor="stock-note">{t("stock.note")}</FieldLabel>
        <Textarea id="stock-note" value={note} maxLength={stockAdjustmentLimits.noteLength} readOnly={locked} rows={3} onChange={(event) => setNote(event.target.value)} aria-describedby="stock-note-hint" />
        <p id="stock-note-hint" className="text-sm text-muted-foreground">{t("stock.noteHint")}</p>
      </Field>
    </div>
    {notice && <SuccessToast key={notice.id} tone="error" open={noticeOpen} onOpenChange={setNoticeOpen}>{notice.text}</SuccessToast>}
    {blocker.state === "blocked" && <ConfirmDialog title={t("stock.discardTitle")} description={t(locked ? "stock.discardDescriptionInDoubt" : "stock.discardDescription")}
      confirm={t("stock.discard")} cancel={t("stock.keepEditing")} onConfirm={() => blocker.proceed()} onCancel={() => blocker.reset()} />}
  </section>;
}

const quantityId = (variantId: string) => `stock-quantity-${variantId}`;

function VariantRow({ row, locked, error, onChange, onTouched, onRemove }: Readonly<{
  row: AdjustmentRow; locked: boolean; error: string | null; onChange: (quantity: string) => void; onTouched: () => void; onRemove: () => void;
}>): ReactNode {
  const { t } = useTranslation();
  const name = rowName(row);
  const view = rowView(row);
  const id = quantityId(row.variantId);
  const marks = [row.status !== "active" ? t("stock.inactive") : null, row.hidden ? t("stock.hidden") : null].filter(Boolean);
  return <li className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:gap-x-4">
    <div className="grid gap-0.5">
      <p className="break-words font-medium">{name}{marks.length > 0 && <span className="ml-2 text-sm font-normal text-muted-foreground">{marks.join(", ")}</span>}</p>
      <p className="text-sm text-muted-foreground">{t("stock.currentStock", { stock: row.stock })}</p>
    </div>
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="icon" disabled={locked} aria-label={t("stock.subtractOne", { name })} onClick={() => onChange(stepQuantity(row.quantity, -1))}><Minus aria-hidden="true" /></Button>
        <Input id={id} type="text" inputMode="numeric" autoComplete="off" className="w-24 text-center tabular-nums" aria-label={t("stock.quantityFor", { name })}
          value={row.quantity} readOnly={locked} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)} onBlur={onTouched} />
        <Button type="button" variant="outline" size="icon" disabled={locked} aria-label={t("stock.addOne", { name })} onClick={() => onChange(stepQuantity(row.quantity, 1))}><Plus aria-hidden="true" /></Button>
        <span className="min-w-20 tabular-nums" aria-live="polite">{view.result !== null ? t("stock.resulting", { from: row.stock, to: view.result }) : ""}</span>
        <Button type="button" variant="ghost" size="icon" disabled={locked} aria-label={t("stock.removeNamed", { name })} onClick={onRemove}><Trash2 aria-hidden="true" /></Button>
      </div>
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  </li>;
}
