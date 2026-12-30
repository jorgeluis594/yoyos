import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { orderReviewResponseSchema, type OrderReviewResponse } from "@shared/contracts/order-review";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { jsonBody, RequestError, requestJson } from "@core/app/lib/request";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";
import type { OrderLinkReview } from "@core/src/features/orders/presentation/order-link";
import { MessageChangesBlock, UndoConfirmDialog, type MessageRow, type UndoProgress } from "@core/src/features/orders/presentation/message-changes-block";
import { OrderReviewDialog, type ReviewDialogResult, type ReviewOrigin } from "@core/src/features/orders/presentation/order-review-dialog";
import { defaultRetryDelaysMs, reviewHeaders, reviewPath, undoMessageMutation, undoRefused } from "@core/src/features/orders/presentation/order-review-client";
import { countsText, meanwhileText, reasonText, rowTime, type ReviewMoney } from "@core/src/features/orders/presentation/order-review-texts";
import { ReviewPoints } from "@core/src/features/orders/presentation/review-points";
import { locationCurrency } from "@shared/locations";

/** What the route gives the view for the seller's review of a chat order. */
export type ReviewViewProps = Readonly<{
  review: OrderReviewResponse;
  /** The page reads the order again: after a review was confirmed or a message undone. */
  onChanged: () => void;
  retryDelaysMs?: readonly number[];
  now?: () => Date;
}>;

type Opened = Readonly<{ origin: ReviewOrigin; opener: string }>;
type Focus = Readonly<{ id: string; nonce: number }>;
export const reviewButtonId = "order-review-open";
export const linkIconId = { copy: "order-link-copy", open: "order-link-open", send: "order-link-send" } as const;

export type ReviewSession = Readonly<{
  /** The reasons of the doubtful changes still on the order, by item id: the marks of the products. */
  marks: ReadonlyMap<string, readonly string[]>;
  linkReview: OrderLinkReview | null;
  /** Under **Productos**: «Por resolver» and **Revisar pedido**. */
  panel: ReactNode;
  /** «Cambios por mensajes». */
  changes: ReactNode;
  /** The dialogs, rendered once at the end of the view. */
  dialogs: ReactNode;
}>;

/**
 * The seller's review on the web order view: the dialog, the marks, the points, the message rows with Deshacer and the state of the link card.
 * It lives above the link card and the panels because the copy and open icons open the dialog.
 */
export function useOrderReviewSession(given: ReviewViewProps | undefined, savedOrder: OrderAggregateResponse | null, blocks: Readonly<{ unsavedItems: boolean; unsavedAny: boolean }>, money: ReviewMoney): ReviewSession {
  const { t, i18n } = useTranslation();
  // A new sale has no order and no review: nothing below runs without both.
  const props = savedOrder ? given : undefined;
  const order = savedOrder;
  const currency = savedOrder?.total.currency ?? locationCurrency;
  const [opened, setOpened] = useState<Opened | null>(null);
  // Set by a confirmation: the link stays visible until the seller takes it or opens another review, even if the route reload brings changes that arrived meanwhile.
  const [revealed, setRevealed] = useState(false);
  const [statusLine, setStatusLine] = useState<string | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [undoing, setUndoing] = useState<Readonly<{ row: MessageRow; progress: UndoProgress }> | null>(null);
  const [undoDone, setUndoDone] = useState(false);
  const nonce = useRef(0);
  const delays = props?.retryDelaysMs ?? defaultRetryDelaysMs;

  // The loader's review, replaced by **Ver más** and by an undo until the loader brings another one: opening the order asks nothing.
  const queryClient = useQueryClient();
  const reviewKey = ["orders", order?.id, "review"];
  const more = useQuery({ queryKey: reviewKey, initialData: props?.review, enabled: false,
    queryFn: ({ signal }) => requestJson(reviewPath(order!.id, "/review?rows=all"), orderReviewResponseSchema, { signal, headers: reviewHeaders }) });
  // A read that started before must not arrive over what is newer.
  const show = (next: OrderReviewResponse | undefined) => void queryClient.cancelQueries({ queryKey: reviewKey, exact: true }).then(() => queryClient.setQueryData(reviewKey, next));
  useEffect(() => { show(props?.review); }, [props?.review]); // eslint-disable-line react-hooks/exhaustive-deps
  const undoMessage = useMutation(undoMessageMutation(order?.id ?? "", delays, (row) => setUndoing({ row, progress: "in_doubt" })));
  // Best effort: repeated once with the same id when core may not have it, and nothing is said when it fails.
  const linkAction = useMutation({ mutationFn: async (input: Readonly<{ id: string; action: "copy" | "open" | "send" }>) => {
    const record = () => requestJson(reviewPath(order!.id, "/link-actions"), z.null(), jsonBody("POST", { version: 1, ...input }, discountHeaders));
    try { await record(); }
    catch (error) {
      if (error instanceof RequestError && error.status !== 0 && error.status < 500) throw error;
      await record();
    }
  } });
  useEffect(() => {
    if (!focus) return;
    const timer = setTimeout(() => document.getElementById(focus.id)?.focus(), 0);
    return () => clearTimeout(timer);
  }, [focus]);
  const focusOn = (id: string) => { nonce.current += 1; setFocus({ id, nonce: nonce.current }); };

  const review = more.data;
  const entry = review?.status.entry ?? "none";
  const active = review !== undefined && entry !== "none";
  const gated = review !== undefined && entry === "link" && review.status.toReview && !revealed;
  const counts = review ? countsText(review.status, t) : null;
  const time = (at: string) => rowTime(at, props?.now?.() ?? new Date(), i18n.language === "pt" ? "pt-BR" : "es-PE");

  const marks = useMemo(() => {
    const byItem = new Map<string, string[]>();
    if (!review || !active) return byItem;
    for (const { change } of review.doubtful) {
      if (change.after === null || change.decision.kind !== "doubtful") continue;
      byItem.set(change.after.itemId, [...(byItem.get(change.after.itemId) ?? []), reasonText(change.decision.reason, t, money, currency)]);
    }
    return byItem;
  }, [review, active, t, money, currency]);

  function open(next: Opened) { setRevealed(false); setStatusLine(null); setUndoDone(false); setOpened(next); }

  function closed(result: ReviewDialogResult) {
    const current = opened;
    setOpened(null);
    if (!current) return;
    if (result.kind === "confirmed") {
      setRevealed(true);
      const total = money(result.total.amount, result.total.currency);
      // With changes that arrived meanwhile the summary already ends with the stored total; otherwise a stored total other than the one shown is named.
      const differs = result.total.currency === result.shownTotal.currency && result.total.amount !== result.shownTotal.amount;
      setStatusLine(result.changedMeanwhile.length > 0 ? meanwhileText(result.changedMeanwhile, total, t) : differs ? t("orderReview.storedTotal", { total }) : null);
      props?.onChanged();
    }
    focusOn(current.opener);
  }

  async function undo(row: MessageRow) {
    if (!order) return;
    setUndoing({ row, progress: "working" });
    if (typeof navigator !== "undefined" && navigator.onLine === false) { setUndoing({ row, progress: "failed" }); return; }
    const undone = await undoMessage.mutateAsync(row).catch((error: unknown) => {
      if (!undoRefused(error)) setUndoing({ row, progress: "failed" });
      else { setUndoing(null); props?.onChanged(); }
      return null;
    });
    if (!undone) return;
    show(undone.review); setUndoing(null); setUndoDone(true); props?.onChanged();
  }

  const linkReview: OrderLinkReview | null = review === undefined || !order ? null : {
    gated, counts, blocked: gated && blocks.unsavedItems, statusLine,
    onRequest: (action) => open({ origin: "link", opener: linkIconId[action] }),
    onTaken: (action) => { setRevealed(false); if (order.source === "whatsapp") linkAction.mutate({ id: crypto.randomUUID(), action }); },
  };

  const showReviewButton = active && entry === "detail" && review.status.toReview;
  const panel = review && active && (review.points.length > 0 || showReviewButton) ? <>
    {review.points.length > 0 && <Card role="region" aria-labelledby="review-points-title">
      <CardHeader><CardTitle id="review-points-title">{t("orderReview.sections.points")}</CardTitle></CardHeader>
      <CardContent><ReviewPoints points={review.points} money={money} currency={currency} /></CardContent>
    </Card>}
    {showReviewButton && <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 pt-4">
      {counts && <p className="text-sm">{counts}</p>}
      <Button id={reviewButtonId} type="button" variant="outline" className="aria-disabled:cursor-not-allowed aria-disabled:opacity-50" aria-disabled={blocks.unsavedAny || undefined}
        aria-describedby={blocks.unsavedAny ? "order-review-blocked" : undefined} onClick={() => { if (!blocks.unsavedAny) open({ origin: "detail", opener: reviewButtonId }); }}>{t("orderReview.card.review")}</Button>
      <span id="order-review-blocked" className="sr-only">{blocks.unsavedAny ? t("orderReview.card.blocked") : ""}</span>
    </CardContent></Card>}
  </> : null;

  const changes = review && (review.messageRows.length > 0 || undoDone) ? <>
    <MessageChangesBlock rows={review.messageRows} moreRows={review.moreRows} moreLoading={more.isFetching} moreFailed={more.isError} blocked={blocks.unsavedAny}
      time={time} onUndo={(row) => { setUndoDone(false); setUndoing({ row, progress: "idle" }); }} onMore={() => void more.refetch()} />
    <p role="status" aria-live="polite" className="text-sm text-muted-foreground empty:hidden">{undoDone ? t("orderReview.changes.done") : ""}</p>
  </> : null;

  const dialogs = <>
    {opened && review && order && <OrderReviewDialog key={opened.opener} origin={opened.origin} orderId={order.id} orderNumber={order.number} initial={{ review, order }} money={money} time={time}
      retryDelaysMs={delays} onClose={closed} onOrderChanged={() => props?.onChanged()} />}
    {undoing && <UndoConfirmDialog changes={undoing.row.changes} pendings={undoing.row.pendings} progress={undoing.progress} onApply={() => void undo(undoing.row)} onKeep={() => setUndoing(null)} />}
  </>;

  return { marks, linkReview, panel, changes, dialogs };
}
