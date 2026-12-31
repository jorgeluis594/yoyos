import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { Minus, Plus, Trash2 } from "lucide-react";
import { confirmOrderReviewResponseSchema, orderReviewResponseSchema, type ConfirmOrderReviewRequest, type ConfirmOrderReviewResponse, type OrderReviewError, type OrderReviewResponse } from "@shared/contracts/order-review";
import { orderAggregateSchema, type OrderAggregateResponse } from "@shared/contracts/orders";
import type { Money } from "@shared/money";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { cn } from "@core/app/lib/utils";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";
import { DoubtMark } from "@core/src/features/orders/presentation/doubt-mark";
import { UndoConfirmDialog, refusalText, type MessageRow, type UndoProgress } from "@core/src/features/orders/presentation/message-changes-block";
import { confirmRefusal, reviewHeaders, reviewPath, undoMessageMutation, undoRefused, untilAnswered, type LoadedReview } from "@core/src/features/orders/presentation/order-review-client";
import {
  correctedLine, estimatedTotal, hasCorrections, invalidItems, isRemoved, itemsLeft, keepItem, parseQuantity, quantityTextOf, reconcile, removeItem, toRequest, typeQuantity,
  type Corrections, type PricingByVariant,
} from "@core/src/features/orders/presentation/order-review-corrections";
import { lineLabel, lineName, lineVariant, messageSummary, reasonText, type ReviewChange, type ReviewMoney } from "@core/src/features/orders/presentation/order-review-texts";
import { FreeDeliveryLossDialog, type FreeDeliveryLoss } from "@core/src/features/orders/presentation/free-delivery-loss-dialog";
import { DiscountRefusalDialog, type DiscountRefusal } from "@core/src/features/orders/presentation/discount-refusal-dialog";
import { saleDocumentSaveConfirmText } from "@core/src/features/orders/presentation/sale-document-text";
import { ReviewPoints } from "@core/src/features/orders/presentation/review-points";
import { variantPricesQuery } from "@core/src/features/orders/presentation/use-kept-pricing";

export type ReviewOrigin = "link" | "detail";
/** What the dialog tells the page when it closes: the confirmation with what arrived meanwhile, or nothing was recorded. */
export type ReviewDialogResult =
  | Readonly<{ kind: "confirmed"; changedMeanwhile: ConfirmOrderReviewResponse["changedMeanwhile"]; total: ConfirmOrderReviewResponse["total"]; shownTotal: Money }>
  | Readonly<{ kind: "closed" }>;

type Item = OrderAggregateResponse["items"][number];
type Alert = Readonly<{ text: string; focus: boolean }>;
type Marked = Readonly<{ itemId: string; item: Item | null; changes: readonly ReviewChange[]; quote: string | null; messageIds: readonly string[] }>;

const itemIdOf = (change: ReviewChange) => (change.after ?? change.before)?.itemId ?? change.id;

function groupMarks(review: OrderReviewResponse, items: readonly Item[]): readonly Marked[] {
  const groups = new Map<string, { changes: ReviewChange[]; quote: string | null }>();
  for (const { change, quote } of review.doubtful) {
    const group = groups.get(itemIdOf(change)) ?? { changes: [], quote: null };
    group.changes.push(change);
    group.quote ??= quote;
    groups.set(itemIdOf(change), group);
  }
  return [...groups].map(([itemId, group]) => ({ itemId, item: group.changes.some((change) => change.after === null) ? null : items.find((item) => item.id === itemId) ?? null,
    changes: group.changes, quote: group.quote, messageIds: [...new Set(group.changes.map((change) => change.messageId))] }));
}

/** Why the review is read-only: cancelled, delivered or shipped; the first one that applies. */
const lockTextOf = (order: OrderAggregateResponse, t: TFunction) => order.cancelled ? t("orderView.failure.cancelled") : order.deliveryStatus === "delivered" ? t("orderView.products.lockedDelivered")
  : order.deliveryStatus === "shipped" ? t("orderView.products.lockedShipped") : null;

type Props = Readonly<{
  origin: ReviewOrigin; orderId: string; orderNumber: number;
  /** The review and the order as the page loaded them: shown at once while the dialog reads them again. */
  initial: LoadedReview;
  money: ReviewMoney; /** The clock time of a message, as the rows show it. */ time: (at: string) => string; retryDelaysMs: readonly number[];
  onClose: (result: ReviewDialogResult) => void;
  /** An undo changed the saved order: the page reads it again. */
  onOrderChanged: () => void;
}>;

/** «Revisa el pedido #N»: the doubtful changes with their controls, the points to resolve, the products and the total. Confirming saves the corrections and records the review. */
export function OrderReviewDialog({ origin, orderId, orderNumber, initial, money, time, retryDelaysMs, onClose, onOrderChanged }: Props) {
  const { t } = useTranslation();
  // The dialog's own read: it starts from what the page had and ignores what the page reads while it is open.
  const queryClient = useQueryClient();
  const dialogKey = ["orders", orderId, "review", "dialog"];
  const read = useQuery({ queryKey: dialogKey, initialData: initial, enabled: false, queryFn: async ({ signal }): Promise<LoadedReview> => {
    const [review, order] = await Promise.all([requestJson(reviewPath(orderId, "/review?rows=all"), orderReviewResponseSchema, { signal, headers: reviewHeaders }),
      requestJson(reviewPath(orderId, "/aggregate"), orderAggregateSchema, { signal, headers: discountHeaders })]);
    return { review, order };
  } });
  const data = read.data;
  const load = read.isFetching ? "loading" : read.isError ? "failed" : read.isFetchedAfterMount ? "ready" : "loading";
  const [corrections, setCorrections] = useState<Corrections>({});
  const [affected, setAffected] = useState<readonly string[]>([]);
  const [alert, setAlert] = useState<Alert | null>(null);
  const [phase, setPhase] = useState<"idle" | "saving" | "in_doubt">("idle");
  const [leaving, setLeaving] = useState(false);
  const [loss, setLoss] = useState<FreeDeliveryLoss | null>(null);
  const [refused, setRefused] = useState<DiscountRefusal | null>(null);
  // **Quitar descuentos** of a refusal only marks it here: core removes the manual discounts when the review is confirmed.
  const [removing, setRemoving] = useState(false);
  const [undoing, setUndoing] = useState<Readonly<{ row: MessageRow; progress: UndoProgress }> | null>(null);
  const [undoDone, setUndoDone] = useState(false);
  const reviewId = useRef(crypto.randomUUID());
  const titleRef = useRef<HTMLHeadingElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const correctionsRef = useRef(corrections);
  const dataRef = useRef(data);
  useEffect(() => { correctionsRef.current = corrections; dataRef.current = data; });

  const { review, order } = data;
  const currency = order.total.currency;
  const marks = useMemo(() => groupMarks(review, order.items), [review, order.items]);
  const markedIds = new Set(marks.flatMap((mark) => mark.item ? [mark.itemId] : []));
  const products = order.items.filter((item) => !markedIds.has(item.id));
  const lockText = lockTextOf(order, t);
  const editable = lockText === null;
  const corrected = hasCorrections(corrections) || removing;
  const busy = phase !== "idle";
  const changedSince = new Map(review.products.map((product) => [product.itemId, product.changedSinceLastReview]));
  const rowOf = (messageId: string) => review.messageRows.find((row) => row.messageId === messageId);

  // The review reads again as it opens, so what it shows is what core holds now. The corrections stay on the items nothing touched.
  async function refresh(touched: readonly string[] = []) {
    const previous = dataRef.current.order.items;
    const { data: fresh, isError } = await read.refetch();
    if (!isError && fresh) setCorrections(reconcile(correctionsRef.current, previous, fresh.order.items, touched));
  }
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (alert?.focus) alertRef.current?.focus(); }, [alert]);

  // The corrected variants' sale price and tiers are read when the seller first corrects them; a failed read leaves the stored prices.
  const [pricing, setPricing] = useState<PricingByVariant>({});
  const priced = useRef(new Set<string>());
  useEffect(() => {
    const wanted = order.items.filter((item) => corrections[item.id]?.kind === "quantity" && !priced.current.has(item.variantId)).map((item) => item.variantId);
    if (wanted.length === 0) return;
    wanted.forEach((id) => priced.current.add(id));
    void queryClient.fetchQuery(variantPricesQuery([...new Set(wanted)])).then((prices) => setPricing((current) => ({ ...current, ...prices })),
      () => wanted.forEach((id) => priced.current.delete(id)));
  }, [corrections, order.items, queryClient]);

  const closeRequest = () => { if (corrected) setLeaving(true); else onClose({ kind: "closed" }); };

  const confirmation = useMutation({ mutationFn: (request: ConfirmOrderReviewRequest) => untilAnswered(() => requestJson(reviewPath(orderId, "/reviews"), confirmOrderReviewResponseSchema,
    jsonBody("POST", request, discountHeaders)), retryDelaysMs, () => setPhase("in_doubt")) });
  const undoMessage = useMutation(undoMessageMutation(orderId, retryDelaysMs, (row) => setUndoing({ row, progress: "in_doubt" })));

  async function confirm(freeDeliveryLoss: "refuse" | "accept" = "refuse") {
    setLoss(null);
    const request = toRequest(corrections);
    if (!request) { document.querySelector<HTMLElement>(`[data-quantity-item="${invalidItems(corrections)[0]}"]`)?.focus(); return; }
    setAlert(null);
    setPhase("saving");
    if (typeof navigator !== "undefined" && navigator.onLine === false) { setAlert({ text: t("orderReview.saveFailed"), focus: false }); setPhase("idle"); return; }
    let saved: ConfirmOrderReviewResponse;
    try {
      saved = await confirmation.mutateAsync({ version: 1, id: reviewId.current, origin, linkAction: null, loaded: review.loaded, corrections: [...request], ...request.length > 0 || removing ? { freeDeliveryLoss } : {}, ...removing ? { removeDiscounts: true as const } : {} });
    } catch (error) { setPhase("idle"); refuse(confirmRefusal(error)); return; }
    setPhase("idle");
    onClose({ kind: "confirmed", changedMeanwhile: saved.changedMeanwhile, total: saved.total, shownTotal });
  }

  function refuse(refusal: OrderReviewError | null) {
    if (!refusal) { setAlert({ text: t("orderReview.saveFailed"), focus: false }); return; }
    // A definite refusal ends this attempt: the next one is a new review.
    reviewId.current = crypto.randomUUID();
    switch (refusal.code) {
      case "FREE_DELIVERY_LOST": setLoss(refusal); return;
      case "DISCOUNTS_COVER_PRODUCTS": case "SELLER_DISCOUNT_LIMIT": setRefused(refusal); return;
      case "REVIEW_OUTDATED": setAffected(refusal.affectedItemIds); setRemoving(false); setAlert({ text: t("orderReview.outdated"), focus: true }); void refresh(refusal.affectedItemIds); return;
      case "ORDER_CHANGED": setAffected([]); setRemoving(false); setAlert({ text: t("orderReview.orderChanged"), focus: true }); void refresh(); return;
      case "DELIVERY_LOCKED": setAlert({ text: t(order.deliveryStatus === "delivered" ? "orderView.products.lockedDelivered" : "orderView.products.lockedShipped"), focus: false }); return;
      case "ORDER_CANCELLED": setAlert({ text: t("orderView.failure.cancelled"), focus: false }); return;
      case "LAST_ITEM": setAlert({ text: t("orderReview.lastItem"), focus: false }); return;
      case "VARIANT_NOT_FOUND": setAlert({ text: t("orderReview.variantGone"), focus: false }); return;
      default: setAlert({ text: t("orderReview.saveFailed"), focus: false });
    }
  }

  async function undo(row: MessageRow) {
    setUndoing({ row, progress: "working" });
    if (typeof navigator !== "undefined" && navigator.onLine === false) { setUndoing({ row, progress: "failed" }); return; }
    const undone = await undoMessage.mutateAsync(row).catch((error: unknown) => {
      if (!undoRefused(error)) setUndoing({ row, progress: "failed" });
      else { setUndoing(null); void refresh(); }
      return null;
    });
    if (!undone) return;
    await queryClient.cancelQueries({ queryKey: dialogKey, exact: true });
    queryClient.setQueryData(dialogKey, undone); setUndoing(null); setUndoDone(true); setAlert(null); setAffected([]);
    reviewId.current = crypto.randomUUID();
    onOrderChanged();
  }

  const shownTotal = estimatedTotal(order.total, order.items, corrections, pricing, order.discounts,
    { cost: order.deliveryCost, atDestination: order.delivery !== null && order.delivery.method !== "store" && order.delivery.pricing.deliveryPayment === "at_destination" }, removing);
  const estimate = shownTotal.amount;

  const allCorrected = marks.some((mark) => mark.item) && marks.every((mark) => !mark.item || corrections[mark.itemId] !== undefined);
  const undoButton = (mark: Marked) => mark.messageIds.map((messageId) => {
    const row = rowOf(messageId);
    if (!row || row.undo.kind === "undone") return null;
    if (row.undo.kind === "refused") return <p key={messageId} className="text-sm text-muted-foreground">{refusalText(row, t)}</p>;
    // Undo reverts the reader's changes while the order is open for messages and its items can still change.
    if (!editable || !review.status.openForMessages) return null;
    return <Button key={messageId} type="button" variant="outline" size="sm" className="w-fit min-h-control max-md:min-h-touch aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
      aria-label={t("orderReview.changes.undoRow", { time: time(row.at), summary: messageSummary(row.changes, t) })} aria-disabled={corrected || busy || undefined} aria-describedby={corrected ? "review-undo-blocked" : undefined}
      onClick={() => { if (!corrected && !busy) { setUndoDone(false); setUndoing({ row, progress: "idle" }); } }}>{t("orderReview.undoMessage")}</Button>;
  });

  const markedRow = (mark: Marked): ReactNode => {
    const { item } = mark;
    const reasons = mark.changes.flatMap((change) => change.decision.kind === "doubtful" ? [reasonText(change.decision.reason, t, money, currency)] : []);
    if (!item) {
      const line = mark.changes.find((change) => change.before)?.before;
      // Of the reasons, only the removed discounts say something the line's title does not.
      const discountsRemoved = line ? mark.changes.find((change) => change.decision.kind === "doubtful" && change.decision.reason.kind === "discounts_removed") : undefined;
      return <li key={mark.itemId} className="grid gap-2 py-3">
        <p className="font-medium">{line ? t("orderReview.removedByMessage", { line: lineLabel(line, t) }) : reasons[0]}</p>
        {discountsRemoved ? <DoubtMark reasons={[t("messageDiscounts.discountsRemoved")]} quote={mark.quote} />
          : mark.quote && <p className="text-sm italic text-muted-foreground">{t("orderReview.quote", { quote: `“${mark.quote}”` })}</p>}
        {undoButton(mark)}
      </li>;
    }
    const name = lineName({ productName: item.productName, variantAttributes: item.variantAttributes });
    const text = quantityTextOf(corrections, item);
    const invalid = parseQuantity(text) === null;
    const removed = isRemoved(corrections, item.id);
    const lastItem = itemsLeft(order.items, corrections) <= 1 && !removed;
    const quantity = parseQuantity(text);
    const set = (value: string) => setCorrections(typeQuantity(corrections, item, value.replace(/\D/g, "").slice(0, 7)));
    const shown = correctedLine(item, corrections, pricing, order.discounts, removing) ?? item;
    return <li key={mark.itemId} className="grid gap-2 py-3" data-item={item.id}>
      <div className="min-w-0">
        <p className="font-medium">{item.productName}</p>
        <p className="text-sm text-muted-foreground">{t("orderReview.lineDetail", { variant: lineVariant({ variantAttributes: item.variantAttributes }) || t("orderView.products.uniqueVariant"),
          price: money(shown.unitPrice.amount, currency), subtotal: money(shown.subtotal.amount, currency) })}</p>
      </div>
      <DoubtMark reasons={reasons} quote={mark.quote} />
      {affected.includes(item.id) && <p className="text-sm font-medium">{t("orderReview.changedMeanwhile")}</p>}
      {editable && !removed && <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon" aria-label={t("orderReview.decrease", { name })} disabled={busy || quantity === null || quantity <= 1} onClick={() => set(String((quantity ?? 1) - 1))}><Minus aria-hidden="true" /></Button>
          <input type="text" inputMode="numeric" autoComplete="off" data-quantity-item={item.id} aria-label={t("orderReview.quantity", { name })} aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `review-quantity-${item.id}` : undefined} disabled={busy} value={text} onChange={(event) => set(event.target.value)}
            onBlur={() => { if (text.trim() === "") set(String(item.quantity)); }}
            className="h-control min-h-touch w-16 rounded-[var(--radius-control)] border bg-background px-2 text-center tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive disabled:opacity-50" />
          <Button type="button" variant="outline" size="icon" aria-label={t("orderReview.increase", { name })} disabled={busy || (quantity !== null && quantity >= 9999)} onClick={() => set(String((quantity ?? 0) + 1))}><Plus aria-hidden="true" /></Button>
        </div>
        <Button type="button" variant="ghost" size="sm" className="max-md:min-h-touch aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-label={t("orderReview.remove", { name })} disabled={busy}
          aria-disabled={lastItem || undefined} aria-describedby={lastItem ? "review-last-item" : undefined} onClick={() => { if (!lastItem) setCorrections(removeItem(corrections, item.id)); }}><Trash2 data-icon="inline-start" aria-hidden="true" />{t("orderReview.remove", { name: "" }).trim()}</Button>
        {undoButton(mark)}
      </div>}
      {invalid && <p id={`review-quantity-${item.id}`} role="alert" className="text-sm text-destructive">{t("orderReview.quantityInvalid")}</p>}
      {editable && removed && <div className="flex flex-wrap items-center gap-2"><p className="text-sm">{t("orderReview.willRemove")}</p>
        <Button type="button" variant="outline" size="sm" aria-label={t("orderReview.keep", { name })} disabled={busy} onClick={() => setCorrections(keepItem(corrections, item.id))}>{t("orderReview.keep", { name: "" }).trim()}</Button></div>}
      {!editable && <div className="flex flex-wrap items-center gap-2">{undoButton(mark)}</div>}
    </li>;
  };

  const section = (id: string, title: string, children: ReactNode) => <section aria-labelledby={id} className="grid gap-2"><h3 id={id} className="text-base font-semibold">{title}</h3>{children}</section>;
  const lastItemNote = itemsLeft(order.items, corrections) <= 1 && editable && marks.some((mark) => mark.item);

  return <>
    <Dialog open onOpenChange={(open) => { if (!open) closeRequest(); }}>
      <DialogContent aria-describedby="review-subtitle" className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:max-w-none max-sm:rounded-none sm:max-w-2xl"
        onOpenAutoFocus={(event) => { event.preventDefault(); titleRef.current?.focus(); }} onCloseAutoFocus={(event) => event.preventDefault()}>
        <DialogHeader className="border-b p-4 sm:p-6">
          <DialogTitle ref={titleRef} tabIndex={-1} className="text-lg font-semibold outline-none">{t("orderReview.title", { number: orderNumber })}</DialogTitle>
          <DialogDescription id="review-subtitle" className={cn(origin !== "link" && "sr-only")}>{origin === "link" ? t("orderReview.subtitle") : t("orderReview.title", { number: orderNumber })}</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-4 sm:p-6" data-testid="review-content">
          <div role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{load === "loading" ? t("orderReview.loading") : undoDone ? t("orderReview.changes.done") : ""}</div>
          {load === "failed" && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-sm text-destructive">{t("orderReview.loadError")}</p>
            <Button type="button" variant="outline" onClick={() => void refresh()}>{t("orderReview.retry")}</Button></div>}
          {alert && <div ref={alertRef} role="alert" tabIndex={-1} className="rounded-md border border-destructive/40 p-3 text-sm text-destructive outline-none">{alert.text}</div>}
          {phase === "in_doubt" && <p role="status" className="text-sm">{t("orderReview.inDoubt")}</p>}
          {lockText && <p role="note" className="text-sm text-muted-foreground">{lockText}</p>}
          {marks.length > 0 && section("review-doubtful", t("orderReview.sections.doubtful"), <>
            {allCorrected && <p className="text-sm">{t("orderReview.allReviewed")}</p>}
            <ul className="divide-y">{marks.map(markedRow)}</ul>
            {lastItemNote && <p id="review-last-item" className="text-sm text-muted-foreground">{t("orderReview.lastItem")}</p>}
            <span id="review-undo-blocked" className="sr-only">{corrected ? t("orderReview.correctionsBlockUndo") : ""}</span>
            {corrected && <p className="text-sm text-muted-foreground">{t("orderReview.correctionsBlockUndo")}</p>}
          </>)}
          {review.points.length > 0 && section("review-points", t("orderReview.sections.points"), <ReviewPoints points={review.points} money={money} currency={currency} />)}
          {section("review-products", t("orderReview.sections.products"), <>
            <ul className="divide-y">{products.map((item) => { const shown = correctedLine(item, corrections, pricing, order.discounts, removing) ?? item; return <li key={item.id} className="grid gap-0.5 py-2">
              <p className="font-medium">{item.productName} <span className="font-normal text-muted-foreground">×{item.quantity}</span></p>
              <p className="text-sm text-muted-foreground">{t("orderReview.lineDetail", { variant: lineVariant({ variantAttributes: item.variantAttributes }) || t("orderView.products.uniqueVariant"),
                price: money(shown.unitPrice.amount, currency), subtotal: money(shown.subtotal.amount, currency) })}</p>
              {review.status.hasPreviousReview && changedSince.get(item.id) && <p className="text-sm font-medium">{t("orderReview.changedSince")}</p>}
            </li>; })}
            {review.removedSinceLastReview.map((line) => <li key={line.itemId} className="py-2 text-sm text-muted-foreground">{t("orderReview.removedSince", { line: lineLabel(line, t) })}</li>)}</ul>
          </>)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 sm:p-6">
          <div>
            <p className="font-semibold tabular-nums">{t("orderReview.total")}: {money(estimate, currency)}</p>
            {removing && <p role="status" className="text-sm">{t("orderDiscounts.review.willRemove")}</p>}
            {corrected && <p className="text-sm text-muted-foreground">{t("orderView.products.estimate")}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {corrected && <Button type="button" variant="outline" disabled={busy} onClick={() => { setCorrections({}); setRemoving(false); setAlert(null); }}>{t("orderReview.discardCorrections")}</Button>}
            <Button type="button" variant="outline" onClick={closeRequest}>{t("orderReview.close")}</Button>
            <Button type="button" disabled={busy || load === "loading"} aria-busy={phase === "saving" || undefined} onClick={() => void confirm()}>{t(phase === "idle" ? "orderReview.confirm" : "orderReview.confirming")}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
    <Dialog open={leaving} onOpenChange={(open) => { if (!open) setLeaving(false); }}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("orderReview.leaveTitle")}</DialogTitle></DialogHeader>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setLeaving(false)}>{t("orderReview.leaveKeep")}</Button>
          <Button type="button" onClick={() => { setLeaving(false); onClose({ kind: "closed" }); }}>{t("orderReview.leaveConfirm")}</Button>
        </div>
      </DialogContent>
    </Dialog>
    {loss && <FreeDeliveryLossDialog loss={loss} money={(value) => money(value.amount, value.currency)} documentSentence={order.taxSubmissionLock ? saleDocumentSaveConfirmText(t, null).body : null}
      onAccept={() => void confirm("accept")} onBack={() => setLoss(null)} />}
    {refused && <DiscountRefusalDialog refusal={refused} money={(value) => money(value.amount, value.currency)} onRemove={() => { setRemoving(true); setRefused(null); }} onBack={() => setRefused(null)} />}
    {undoing && <UndoConfirmDialog changes={undoing.row.changes} pendings={undoing.row.pendings} progress={undoing.progress} onApply={() => void undo(undoing.row)} onKeep={() => setUndoing(null)} />}
  </>;
}
