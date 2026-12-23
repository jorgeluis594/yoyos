import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WebPaymentMethodResponse } from "@shared/contracts/payment-methods";
import { buyersSeeNothing, move } from "./payment-method-form";
import { PaymentMethodDialog, type DialogMode } from "./payment-method-dialog";
import { actionsTriggerId, PaymentMethodRow } from "./payment-method-row";
import { paymentMethodsClient, type PaymentMethodsClient } from "./payment-methods-client";
import { Alert } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader } from "@core/app/components/ui/empty";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";

type ListState = Readonly<{ status: "loading" } | { status: "error" } | { status: "loaded"; methods: readonly WebPaymentMethodResponse[]; limit: number }>;
type Toast = Readonly<{ id: number; text: string; tone: "success" | "error" }>;
type Opener = Readonly<{ id: string | null }>;

/** «Medios de cobro»: the client side of the management API. The loader only checks the session. */
export function PaymentMethodsScreen({ client = paymentMethodsClient, cardsEnabled = false }: { client?: PaymentMethodsClient; cardsEnabled?: boolean }) {
  const { t } = useTranslation();
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [dialog, setDialog] = useState<{ mode: DialogMode; opener: Opener } | null>(null);
  const [deleting, setDeleting] = useState<{ method: WebPaymentMethodResponse; opener: Opener } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  // The delete dialog empties itself when it closes, so the button that opened it is remembered apart.
  const deleteOpener = useRef<Opener>({ id: null });
  const [dragOrder, setDragOrder] = useState<readonly WebPaymentMethodResponse[] | null>(null);

  const notify = useCallback((text: string, tone: Toast["tone"] = "success") => setToast({ id: Date.now(), text, tone }), []);
  const load = useCallback(async (): Promise<readonly WebPaymentMethodResponse[] | null> => {
    const loaded = await client.list();
    if (!loaded.success) return null;
    setList({ status: "loaded", methods: loaded.data.methods, limit: loaded.data.limit });
    return loaded.data.methods;
  }, [client]);
  // A failed reload keeps what is on screen: a list already shown is better than an error screen.
  const reload = load;
  useEffect(() => {
    let active = true;
    void client.list().then((loaded) => {
      if (!active) return;
      setList(loaded.success ? { status: "loaded", methods: loaded.data.methods, limit: loaded.data.limit } : { status: "error" });
    });
    return () => { active = false; };
  }, [client]);

  const methods = list.status === "loaded" ? list.methods : [];
  const limit = list.status === "loaded" ? list.limit : 0;
  const setMethods = (next: readonly WebPaymentMethodResponse[]) => setList((current) => current.status === "loaded" ? { ...current, methods: next } : current);

  async function retry() { setList({ status: "loading" }); if ((await load()) === null) setList({ status: "error" }); }

  /** An optimistic change: the row goes back to where it was when the server does not confirm it. */
  async function applyOptimistic(next: readonly WebPaymentMethodResponse[], send: () => Promise<{ ok: boolean; reload: boolean; methods?: readonly WebPaymentMethodResponse[] }>) {
    if (busy.current) return;
    busy.current = true;
    const previous = methods;
    setMethods(next);
    const outcome = await send();
    busy.current = false;
    if (outcome.ok) { if (outcome.methods) setMethods(outcome.methods); notify(t("paymentMethods.toast.changesSaved")); return; }
    setMethods(previous);
    notify(t("paymentMethods.toast.changeFailed"), "error");
    if (outcome.reload) void reload();
  }

  const reorderTo = (next: readonly WebPaymentMethodResponse[]) => applyOptimistic(next, async () => {
    const saved = await client.reorder(next.map((method) => method.id));
    return saved.success ? { ok: true, reload: false, methods: saved.data.methods } : { ok: false, reload: saved.error.code === "PAYMENT_METHODS_CHANGED" };
  });

  function setVisibility(method: WebPaymentMethodResponse, visible: boolean) {
    if (method.kind === "cash" || method.kind === "card") return;
    void applyOptimistic(methods.map((current) => current.id === method.id ? { ...method, visibleToBuyers: visible } : current), async () => {
      const saved = await client.setVisibility(method.id, visible);
      if (!saved.success) return { ok: false, reload: saved.error.code === "PAYMENT_METHOD_CHANGED" || saved.error.code === "PAYMENT_METHOD_NOT_FOUND" };
      return { ok: true, reload: false, methods: methods.map((current) => current.id === method.id ? saved.data : current) };
    });
  }

  function moveBy(method: WebPaymentMethodResponse, direction: "up" | "down") {
    const index = methods.findIndex((current) => current.id === method.id);
    void reorderTo(move(methods, method.id, direction === "up" ? index - 1 : index + 1));
  }

  /** Drop: the order is saved only now, and only when it changed. */
  function commitDrag() {
    const order = dragOrder;
    setDragId(null); setDragOrder(null);
    if (order && order.map((method) => method.id).join() !== methods.map((method) => method.id).join()) void reorderTo(order);
  }
  /** Dragend also fires after Escape or a drop outside the list: it only puts the rows back. */
  function endDrag() { setDragId(null); setDragOrder(null); }
  function dragOver(overId: string) {
    if (!dragId || dragId === overId) return;
    const base = dragOrder ?? methods;
    setDragOrder(move(base, dragId, base.findIndex((method) => method.id === overId)));
  }

  function openDialog(mode: DialogMode, openerId: string | null) { setDialog({ mode, opener: { id: openerId } }); }
  function focusOpener(opener: Opener | undefined) {
    // A deleted or re-rendered row no longer has its menu button: «Agregar medio de cobro» takes the focus.
    const target = (opener?.id ? document.getElementById(actionsTriggerId(opener.id)) : null) ?? addButton.current;
    target?.focus();
  }

  function dialogSaved(method: WebPaymentMethodResponse, outcome: "saved" | "already_saved") {
    notify(t(outcome === "saved" ? "paymentMethods.toast.saved" : "paymentMethods.toast.alreadySaved"));
    void reload().then((loaded) => {
      if (loaded === null) setMethods(methods.some((current) => current.id === method.id) ? methods.map((current) => current.id === method.id ? method : current) : [...methods, method]);
    });
    setDialog(null);
  }

  async function confirmDelete() {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    const { method } = deleting;
    const removed = await client.remove(method.id);
    const after = await reload();
    setDeleteBusy(false);
    const stillThere = after?.some((current) => current.id === method.id) ?? !removed.success;
    notify(t(stillThere ? "paymentMethods.toast.deleteFailed" : "paymentMethods.toast.deleted"), stillThere ? "error" : "success");
    setDeleting(null);
  }

  const atLimit = list.status === "loaded" && methods.length >= limit;
  return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("paymentMethods.title")}</PageHeader.Title>
      <PageHeader.Description>{t("paymentMethods.description")}</PageHeader.Description></PageHeader.Heading>
      <PageHeader.Actions><Button ref={addButton} type="button" disabled={list.status !== "loaded" || atLimit} aria-describedby={atLimit ? "payment-methods-limit" : undefined}
        onClick={() => openDialog({ kind: "add" }, null)}>{t("paymentMethods.add")}</Button></PageHeader.Actions></PageHeader>
    {atLimit && <p id="payment-methods-limit" className="text-sm text-muted-foreground">{t("paymentMethods.limitReached", { limit })}</p>}
    {list.status === "loading" && <div role="status" aria-label={t("paymentMethods.loadingList")} className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-20 w-full" />)}</div>}
    {list.status === "error" && <Alert variant="destructive" className="flex flex-col items-start gap-2">{t("paymentMethods.loadError")}
      <Button type="button" variant="outline" size="sm" onClick={() => void retry()}>{t("paymentMethods.retry")}</Button></Alert>}
    {list.status === "loaded" && buyersSeeNothing(methods) && <Alert variant="warning">{t("paymentMethods.noBuyersNotice")}</Alert>}
    {list.status === "loaded" && methods.length === 0 && <Empty><EmptyHeader><EmptyDescription>{t("paymentMethods.empty")}</EmptyDescription></EmptyHeader></Empty>}
    {list.status === "loaded" && methods.length > 0 && <ul aria-label={t("paymentMethods.list")} className="flex flex-col gap-3" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); commitDrag(); }}>
      {(dragOrder ?? methods).map((method, index, shown) => <PaymentMethodRow key={method.id} method={method} first={index === 0} last={index === shown.length - 1}
        onVisibility={(visible) => setVisibility(method, visible)} onEdit={() => openDialog({ kind: "edit", method }, method.id)} onMove={(direction) => moveBy(method, direction)}
        onDelete={() => { deleteOpener.current = { id: method.id }; setDeleting({ method, opener: { id: method.id } }); }} dragging={dragId === method.id}
        onDragStart={() => setDragId(method.id)} onDragOver={() => dragOver(method.id)} onDragEnd={endDrag} />)}</ul>}
    {dialog && <PaymentMethodDialog mode={dialog.mode} client={client} limit={limit} cardsEnabled={cardsEnabled} onClose={() => setDialog(null)} onSaved={dialogSaved}
      onReload={() => void reload()} onCloseAutoFocus={(event) => { event.preventDefault(); focusOpener(dialog.opener); }} />}
    <Dialog open={deleting !== null} onOpenChange={(open) => { if (!open && !deleteBusy) setDeleting(null); }}>
      <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); focusOpener(deleteOpener.current); }}>
        {deleting && <><DialogHeader><DialogTitle>{t("paymentMethods.delete.title", { name: deleting.method.name })}</DialogTitle>
          <DialogDescription>{t(deleting.method.kind === "cash" || deleting.method.kind === "card" ? "paymentMethods.delete.bodyCash" : "paymentMethods.delete.body")}</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="outline" disabled={deleteBusy} onClick={() => setDeleting(null)}>{t("paymentMethods.delete.keep")}</Button>
            <Button type="button" variant="destructive" disabled={deleteBusy} onClick={() => void confirmDelete()}>
              {t(deleteBusy ? "paymentMethods.delete.deleting" : "paymentMethods.delete.confirm")}</Button></DialogFooter></>}
      </DialogContent>
    </Dialog>
    {toast && <SuccessToast key={toast.id} open onOpenChange={(open) => { if (!open) setToast(null); }} tone={toast.tone}>{toast.text}</SuccessToast>}
  </div>;
}
