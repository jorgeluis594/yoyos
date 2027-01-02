import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { personNameText } from "@core/src/features/users/client-composition";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Check, Copy, Ellipsis, Printer, Send } from "lucide-react";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { savedCustomerName } from "@core/src/features/orders/presentation/saved-customer-name";
import { formatCurrency } from "@core/app/format-currency";
import type { OrderLink, OrderLinkReview } from "@core/src/features/orders/presentation/order-link";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { PageHeader } from "@core/app/components/ui/page-header";
import { textLinkClass } from "@core/app/components/ui/text-link";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";
import { cn } from "@core/app/lib/utils";
import type { PaymentFormat } from "@core/src/features/orders/presentation/payment-row";

type Order = OrderAggregateResponse;

export type SavedOrderLabel = Readonly<{ key: string; text: string; tone: "warning" | "info" | "neutral" | "done" }>;

/** The labels on the title line: «Completado» or «Cancelado» alone, or the payment («Pago por revisar», «Por cobrar S/ 60.00», «Pagado») and the delivery. */
export function savedOrderLabels(order: Order, t: TFunction, language: string): readonly SavedOrderLabel[] {
  if (order.cancelled) return [{ key: "order", text: t("orderSaved.labels.cancelled"), tone: "neutral" }];
  if (order.status === "completed") return [{ key: "order", text: t("orderSaved.labels.completed"), tone: "done" }];
  const reported = order.payments.some((payment) => payment.status === "reported");
  const payment: SavedOrderLabel = reported ? { key: "payment", text: t("orderSaved.labels.review"), tone: "info" }
    : order.balanceDue.amount > 0 ? { key: "payment", text: t("orderSaved.labels.toCollect", { amount: formatCurrency(order.balanceDue.amount, order.balanceDue.currency, language) }), tone: "warning" }
    : { key: "payment", text: t("orderSaved.labels.paid"), tone: "done" };
  return [payment, { key: "delivery", text: t(`orderSaved.labels.${order.deliveryStatus}`), tone: "neutral" }];
}

/** A label: a badge, or a muted text with a check once there is nothing left to do («Pagado», «Completado»). */
export function StateLabel({ label }: Readonly<{ label: Pick<SavedOrderLabel, "text" | "tone"> }>) {
  if (label.tone === "done") return <span className="inline-flex items-center gap-1 text-sm text-muted-foreground"><Check className="size-3.5 text-[var(--success)]" aria-hidden="true" />{label.text}</span>;
  return <Badge variant={label.tone === "neutral" ? "secondary" : label.tone}>{label.text}</Badge>;
}

const copiedForMs = 3000;

/** **Copiar enlace** in the line under the title; a WhatsApp order with something to review asks for the review first, as the link card did. */
function CopyLink({ link, review }: Readonly<{ link: OrderLink; review: OrderLinkReview | null }>) {
  const { t } = useTranslation();
  const [said, setSaid] = useState<"copied" | "copyFailed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const className = cn(textLinkClass, "inline-flex items-center gap-1 font-normal no-underline hover:underline aria-disabled:cursor-not-allowed aria-disabled:opacity-50");
  if (link.kind === "subdomain_required") return link.appearancePath === null ? <span className="text-muted-foreground">{t("sectionRefused.askAdministrator")}</span>
    : <Link to={link.appearancePath} className={className}>{t("orderSaved.header.chooseStoreLink")}</Link>;
  if (link.kind !== "ready") return null;
  const blocked = review?.gated && review.blocked;
  async function copy(url: string) {
    if (blocked) return;
    if (review?.gated) { review.onRequest("copy"); return; }
    clearTimeout(timer.current);
    try { await navigator.clipboard.writeText(url); } catch { setSaid("copyFailed"); return; }
    review?.onTaken("copy");
    setSaid("copied");
    timer.current = setTimeout(() => setSaid(null), copiedForMs);
  }
  return <>
    <button id="order-link-copy" type="button" data-slot="inline-action" className={className} aria-disabled={blocked || undefined} aria-haspopup={review?.gated ? "dialog" : undefined}
      aria-describedby={blocked ? "order-link-blocked" : undefined} onClick={() => void copy(link.url)}><Copy className="size-3.5" aria-hidden="true" />{t("orderSaved.header.copyLink")}</button>
    {blocked && <span id="order-link-blocked" className="sr-only">{t("orderReview.card.blocked")}</span>}
    <span role={said === "copyFailed" ? "alert" : "status"} className={cn("empty:hidden", said === "copyFailed" ? "text-destructive" : "sr-only")}>{said ? t(`orderSaved.header.${said}`) : ""}</span>
    {review?.gated && <span className="basis-full">{t("orderReview.card.reviewFirst")}{review.counts && <> <span className="font-medium text-foreground">{review.counts}</span></>}</span>}
    {review?.statusLine && <span role="status" className="basis-full">{review.statusLine}</span>}
  </>;
}

/**
 * **Enviar enlace**: opens the chat of the order's contact with the message written. A WhatsApp order with something to review asks for the review first.
 * Nothing is recorded when the browser blocks the new tab; `noopener` is not passed to `window.open` because it would make it return `null` and hide that case.
 */
function SendLink({ link, phone, review }: Readonly<{ link: OrderLink; phone: string; review: OrderLinkReview | null }>) {
  const { t } = useTranslation();
  if (link.kind !== "ready" || link.sendUrl === null) return null;
  const sendUrl = link.sendUrl;
  const blocked = review?.gated && review.blocked;
  function send() {
    if (blocked) return;
    if (review?.gated) { review.onRequest("send"); return; }
    const tab = window.open(sendUrl, "_blank");
    if (tab === null) return;
    tab.opener = null;
    review?.onTaken("send");
  }
  return <button id="order-link-send" type="button" data-slot="inline-action" aria-label={t("orderSaved.header.sendLinkLabel", { phone: spacedPhone(phone) })} aria-disabled={blocked || undefined}
    aria-haspopup={review?.gated ? "dialog" : undefined} aria-describedby={blocked ? "order-link-blocked" : undefined}
    className={cn(textLinkClass, "inline-flex items-center gap-1 font-normal no-underline hover:underline aria-disabled:cursor-not-allowed aria-disabled:opacity-50")} onClick={send}>
    <Send className="size-3.5" aria-hidden="true" />{t("orderSaved.header.sendLink")}</button>;
}

/** What the route's sale document actions give the header (the invoicing feature builds it): the button, the items of **Más acciones**, the number, notices and overlays. */
export type HeaderSaleDocument = Readonly<{
  button: ReactNode;
  menuItems: readonly ReactNode[];
  number: string | null;
  send?: ReactNode;
  notices: ReactNode;
  overlays: ReactNode;
}>;

/** What only an order sold at the counter has: who sold and who charged (`null` when the name could not be read) and its ticket. */
export type InStoreOrder = Readonly<{ sellerName: string | null; cashierName: string | null; onPrintTicket: () => void }>;

export type SavedHeaderProps = Readonly<{
  order: Order; format: PaymentFormat; headerRef: RefObject<HTMLDivElement | null>;
  /** Unsaved edits of products or delivery: the save buttons replace the label and sale document buttons. */
  unsaved: boolean; busy: boolean; saving: boolean;
  /** False while the sticky bar below `lg` offers **Guardar cambios**: it is shown once. */
  showSave?: boolean;
  link: OrderLink; linkReview: OrderLinkReview | null;
  /** The sale document's button, items and number; `null` before it is known. */
  saleDocument: HeaderSaleDocument | null;
  onPrint: () => void; onDiscard: () => void; onSave: () => void; onCancel?: () => void;
  /** `null` or absent for an order of any other origin. */
  inStore?: InStoreOrder | null;
}>;

/** «Pedido #N»: its labels, one line with the customer, date, origin, sale document and **Copiar enlace**, and the actions. */
export function SavedHeader({ order, format, headerRef, unsaved, busy, saving, showSave = true, link, linkReview, saleDocument, onPrint, onDiscard, onSave, onCancel, inStore }: SavedHeaderProps) {
  const { t, i18n } = useTranslation();
  const labels = savedOrderLabels(order, t, i18n.language);
  const customer = savedCustomerName(order, t);
  // Core sends an in-store sale as a manual one, for installed apps: the web knows it from its own loader.
  const facts = [customer, format.date(order.createdAt), ...(order.place ? [order.place.branch.name] : []), t(`orderSaved.header.from.${inStore ? "in_store" : order.source}`),
    ...(typeof inStore?.sellerName === "string" ? [t("orderSaved.header.soldBy", { name: personNameText(t, inStore.sellerName) })] : []),
    ...(typeof inStore?.cashierName === "string" ? [t("orderSaved.header.chargedBy", { name: personNameText(t, inStore.cashierName) })] : [])];
  const parts: ReactNode[] = [...facts,
    ...(saleDocument?.number ? [<span key="sale-document" className="text-foreground" data-testid="header-sale-document-number">{saleDocument.number}</span>] : []),
    ...(saleDocument?.send ? [<span key="sale-document-send">{saleDocument.send}</span>] : []),
    ...(!order.cancelled && (link.kind === "ready" || link.kind === "subdomain_required") ? [<CopyLink key="link" link={link} review={linkReview} />,
      ...(order.buyerContact?.phone ? [<SendLink key="send" link={link} phone={order.buyerContact.phone} review={linkReview} />] : [])] : [])];
  const pending = unsaved && !order.cancelled;
  const canCancel = onCancel !== undefined && !order.cancelled && order.status === "active" && order.deliveryStatus === "pending";
  const menuItems = [
    ...(canCancel ? [<DropdownMenuItem key="cancel" variant="destructive" aria-disabled={pending || busy || undefined} aria-describedby={pending ? "order-cancel-blocked" : undefined}
      className="aria-disabled:opacity-50" onSelect={(event) => { if (pending || busy) event.preventDefault(); else onCancel?.(); }}>{t("orderCancellation.cancel")}</DropdownMenuItem>] : []),
    ...(saleDocument?.menuItems ?? []),
    ...(inStore ? [<DropdownMenuItem key="print-ticket" onSelect={inStore.onPrintTicket}>{t("orderSaved.header.printTicket")}</DropdownMenuItem>] : []),
  ];
  return <div ref={headerRef} className="flex flex-col gap-3">
    <PageHeader>
      <PageHeader.Heading>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <PageHeader.Title id="order-view-title" tabIndex={-1} className="outline-none">{t("orders.orderNumber", { number: order.number })}</PageHeader.Title>
          <ul aria-label={t("orderSaved.labels.name", { labels: labels.map((label) => label.text).join(", ") })} className="flex flex-wrap items-center gap-2">
            {labels.map((label) => <li key={label.key}><StateLabel label={label} /></li>)}
          </ul>
        </div>
        <div aria-label={t("orderSaved.header.info")} role="group" className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-muted-foreground">
          {/* Each separator stays with the item before it, so a wrapped line never starts with «·». */}
          {parts.map((part, index) => <span key={index} className="inline-flex items-center gap-1.5">{part}{index < parts.length - 1 && <span aria-hidden="true">·</span>}</span>)}
        </div>
      </PageHeader.Heading>
      <PageHeader.Actions className="max-sm:grid max-sm:w-full max-sm:grid-cols-[1fr_1fr_auto] max-sm:gap-2">
        {pending ? <>
          <p className="text-sm text-muted-foreground max-sm:col-span-full">{t("orderSaved.header.unsaved")}</p>
          <Button type="button" variant="outline" disabled={busy} onClick={onDiscard}>{t("orderSaved.header.discard")}</Button>
          {showSave && <Button type="button" disabled={busy} aria-busy={saving || undefined} onClick={onSave}>{t(saving ? "orderView.header.saving" : "orderView.header.saveChanges")}</Button>}
        </> : <>
          <Button type="button" variant="outline" onClick={onPrint}>
            <Printer data-icon="inline-start" aria-hidden="true" /><span className="max-sm:hidden">{t("dispatchLabels.print")}</span><span className="sm:hidden">{t("orderSaved.header.printShort")}</span></Button>
          {saleDocument?.button}
        </>}
        {menuItems.length > 0 && <DropdownMenu>
          <DropdownMenuTrigger asChild><Button type="button" variant="outline" size="icon" aria-label={t("orderSaved.header.more")} className="max-sm:col-start-3"><Ellipsis aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent>{menuItems}</DropdownMenuContent>
        </DropdownMenu>}
        {pending && canCancel && <span id="order-cancel-blocked" className="sr-only">{t("orderView.status.saveFirst")}</span>}
      </PageHeader.Actions>
    </PageHeader>
    {saleDocument?.notices}
  </div>;
}

/** The alerts under the header that only a saved order has: the conflict, the order that moved on, and the result of the last save. */
export function SavedNotices({ notice, order, onReload, alertRef }: Readonly<{
  notice: Readonly<{ kind: "success"; text: string }> | Readonly<{ kind: "conflict" }> | Readonly<{ kind: "locked"; code: "DELIVERY_LOCKED" | "ORDER_CANCELLED" }>;
  order: Order; onReload: () => void; alertRef: RefObject<HTMLDivElement | null>;
}>): ReactNode {
  const { t } = useTranslation();
  if (notice.kind === "success") return <p role="status" className="text-sm text-[var(--success)]">{notice.text}</p>;
  const lockedText = notice.kind !== "locked" ? null : t(`orderView.failure.${notice.code === "ORDER_CANCELLED" || order.cancelled ? "cancelled" : order.deliveryStatus === "delivered" ? "delivered" : "shipped"}`);
  const text = notice.kind === "conflict" ? t("orderView.failure.conflict") : lockedText;
  return <Alert ref={alertRef} role="alert" variant="destructive" tabIndex={-1} className="outline-none">
    <AlertDescription className="flex flex-wrap items-center gap-3">
      <span>{text}</span>
      {(notice.kind === "conflict" || notice.kind === "locked") && <Button type="button" variant="outline" onClick={onReload}>{t("orderView.failure.reload")}</Button>}
    </AlertDescription>
  </Alert>;
}
