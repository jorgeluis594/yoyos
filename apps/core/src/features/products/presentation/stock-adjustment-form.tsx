import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useBlocker, useNavigate } from "react-router";
import { Minus, Plus, Trash2 } from "lucide-react";
import { stockAdjustmentLimits, type StockAdjustmentRequest } from "@shared/contracts/stock";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PageHeader } from "@core/app/components/ui/page-header";
import { SuccessToast } from "@core/app/components/ui/toast";
import { Textarea } from "@core/app/components/ui/textarea";
import { TextLink } from "@core/app/components/ui/text-link";
import { ConfirmDialog } from "@core/src/shared/presentation/confirm-dialog";
import { sendAdjustment, type SendAdjustment, type SendOutcome } from "@core/src/features/products/presentation/stock-client";
import {
  addRow, applyRejection, atLineLimit, buildRequest, firstBlockedRow, groupRows, removeRow, rowFromSearch, rowName, rowView, setQuantity, stepQuantity, touchRows,
  type AdjustmentRow, type Phase, type RowMarks,
} from "@core/src/features/products/presentation/stock-adjustment-model";
import { issueText, markText, rejectionText } from "@core/src/features/products/presentation/stock-texts";
import { StockVariantCombobox, type VariantSearchModel } from "@core/src/features/products/presentation/stock-variant-combobox";

/** What the history shows as a toast when the form closes on save (it travels in the navigation state). */
export type StockToastState = Readonly<{ stockToast: Readonly<{ kind: "saved"; count: number } | { kind: "already_recorded" }> }>;

/** How long a send waits for its answer before the form treats it as in doubt (initial value, adjustable). */
export const defaultDoubtAfterMs = 15_000;

type Props = Readonly<{
  /** The history's address (localized), where the form returns on save and on cancel. */
  base: string;
  /** Rows the form opens with: the variant «Nuevo ajuste» was opened from. */
  initialRows?: readonly AdjustmentRow[];
  /** For tests: a prepared transport and search instead of the network ones. */
  send?: SendAdjustment;
  search?: VariantSearchModel;
  doubtAfterMs?: number;
}>;

type Notice = Readonly<{ text: string; id: number }>;

/** «Nuevo ajuste»: variants, signed quantities and a note, saved all or nothing. The adjustment's id is made when the form opens and travels on every retry. */
export function StockAdjustmentForm({ base, initialRows = [], send = sendAdjustment, search, doubtAfterMs = defaultDoubtAfterMs }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [adjustmentId] = useState(() => crypto.randomUUID());
  const [rows, setRows] = useState<readonly AdjustmentRow[]>(initialRows);
  const [note, setNote] = useState("");
  const [marks, setMarks] = useState<RowMarks>({});
  const [phase, setPhase] = useState<Phase>({ kind: "editing" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const alert = useRef<HTMLDivElement>(null);
  const attempt = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const leaving = useRef(false);
  const noticeCount = useRef(0);

  const locked = phase.kind !== "editing";
  const inDoubt = phase.kind === "in_doubt";
  const dirty = rows.length > 0;
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && !leaving.current && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { if (!leaving.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  // Leaving the page drops whatever is still on its way: nothing it answers may touch another screen.
  useEffect(() => () => { attempt.current += 1; clearTimeout(timer.current); controller.current?.abort(); }, []);
  useEffect(() => { if (inDoubt) alert.current?.focus(); }, [inDoubt]);

  const tell = (text: string) => { noticeCount.current += 1; setNotice({ text, id: noticeCount.current }); setNoticeOpen(true); };

  function close(state: StockToastState) {
    leaving.current = true;
    void navigate(base, { state });
  }

  /** Applies the answer of the visible attempt. `fromDoubt`: the first attempt's fate is still unknown, so only a verdict about it ends the doubt. */
  function settle(outcome: SendOutcome, request: StockAdjustmentRequest, fromDoubt: boolean) {
    switch (outcome.kind) {
      case "saved": return close({ stockToast: { kind: "saved", count: outcome.response.movements.length } });
      case "already_recorded": return close({ stockToast: { kind: "already_recorded" } });
      case "rejected": {
        const rejection = applyRejection(rows, outcome.error);
        setRows(rejection.rows);
        setMarks(rejection.marks);
        setPhase({ kind: "editing" });
        tell(rejection.summary ? rejectionText(t, rejection.summary) : t("stock.notSaved"));
        return;
      }
      case "not_sent": case "not_saved":
        setPhase(fromDoubt ? { kind: "in_doubt", request } : { kind: "editing" });
        tell(outcome.kind === "not_sent" ? t("stock.notSent") : t("stock.notSaved"));
        return;
      case "in_doubt":
        setPhase({ kind: "in_doubt", request });
        tell(t("stock.inDoubtToast"));
        return;
    }
  }

  function submit(request: StockAdjustmentRequest, fromDoubt: boolean) {
    attempt.current += 1;
    const mine = attempt.current;
    controller.current?.abort();
    clearTimeout(timer.current);
    const own = new AbortController();
    controller.current = own;
    setPhase({ kind: "sending", attempt: mine, request });
    // No answer in time: the form locks and this attempt no longer counts, so a late answer cannot change the screen.
    timer.current = setTimeout(() => {
      if (attempt.current !== mine) return;
      attempt.current += 1;
      own.abort();
      settle({ kind: "in_doubt" }, request, fromDoubt);
    }, doubtAfterMs);
    void send(request, own.signal).then((outcome) => {
      if (attempt.current !== mine) return;
      clearTimeout(timer.current);
      settle(outcome, request, fromDoubt);
    });
  }

  function save() {
    if (locked) return;
    const request = buildRequest(adjustmentId, rows, note);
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
    if (mark) return markText(t, mark);
    const shown = rowView(row).shownIssue;
    return shown ? issueText(t, shown, row) : null;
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
          : <Button type="button" disabled={rows.length === 0 || locked} aria-busy={locked || undefined} onClick={save}>{phase.kind === "sending" ? t("stock.saving") : t("stock.save")}</Button>}
      </PageHeader.Actions>
    </PageHeader>
    {inDoubt && <Alert ref={alert} tabIndex={-1} variant="warning" className="mt-4 outline-none"><AlertDescription>{t("stock.inDoubtAlert")}</AlertDescription></Alert>}
    <div className="mt-6 grid max-w-3xl gap-6">
      <StockVariantCombobox id="stock-add-variant" label={t("stock.addVariant")} mode="adjust" pickedIds={pickedIds} disabled={locked || limit} model={search}
        hint={limit ? t("stock.limitReached", { max: stockAdjustmentLimits.lines }) : undefined}
        onPick={(entry) => { setRows((current) => addRow(current, rowFromSearch(entry.product, entry.variant))); }} />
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
    {blocker.state === "blocked" && <ConfirmDialog title={t("stock.discardTitle")} description={t(inDoubt ? "stock.discardDescriptionInDoubt" : "stock.discardDescription")}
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
