import { EllipsisVertical, GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { WebPaymentMethodResponse } from "@shared/contracts/payment-methods";
import { methodDetail } from "./payment-method-form";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { Switch } from "@core/app/components/ui/switch";

type Props = Readonly<{
  method: WebPaymentMethodResponse;
  first: boolean;
  last: boolean;
  onVisibility: (visible: boolean) => void;
  onEdit: () => void;
  onMove: (direction: "up" | "down") => void;
  onDelete: () => void;
  dragging: boolean;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
}>;

export const actionsTriggerId = (id: string) => `payment-method-actions-${id}`;

export function PaymentMethodRow({ method, first, last, onVisibility, onEdit, onMove, onDelete, dragging, onDragStart, onDragOver, onDragEnd }: Props) {
  const { t } = useTranslation();
  const detail = methodDetail(method);
  const recordOnly = method.kind === "cash" || method.kind === "card";
  const hidden = !recordOnly && !method.visibleToBuyers;
  return <li data-testid="payment-method-row" draggable onDragStart={(event) => {
    // Firefox starts no drag without data.
    event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", method.id); onDragStart();
  }} onDragOver={(event) => { event.preventDefault(); onDragOver(); }} onDragEnd={onDragEnd}
    className={`flex items-center gap-2 rounded-[var(--radius-card)] border border-border bg-card p-3 ${dragging ? "opacity-50" : ""}`}>
    <Button type="button" variant="ghost" size="icon" aria-label={t("paymentMethods.moveNamed", { name: method.name })} className="size-11 cursor-grab touch-none">
      <GripVertical aria-hidden="true" /></Button>
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div className="flex flex-wrap items-center gap-2"><span data-testid="payment-method-name" className="min-w-0 break-words font-medium">{method.name}</span>
        {hidden && <Badge variant="outline">{t("paymentMethods.hidden")}</Badge>}</div>
      <span className="text-sm text-muted-foreground">{t(`paymentMethods.kind.${method.kind}`)}</span>
      {detail && <span className="break-words text-sm text-muted-foreground">
        {detail.kind === "holder" ? detail.holder : t("paymentMethods.detailAccount", { bank: detail.bank, last4: detail.last4 })}</span>}
    </div>
    {method.kind === "cash" || method.kind === "card"
      ? <span className="max-w-32 text-right text-sm text-muted-foreground">{t("paymentMethods.cashOnly")}</span>
      : <Switch checked={method.visibleToBuyers} onCheckedChange={onVisibility} aria-label={t("paymentMethods.showNamedToBuyers", { name: method.name })} />}
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button id={actionsTriggerId(method.id)} type="button" variant="ghost" size="icon" className="size-11" aria-label={t("paymentMethods.actionsNamed", { name: method.name })}>
          <EllipsisVertical aria-hidden="true" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem aria-label={t("paymentMethods.editNamed", { name: method.name })} onSelect={onEdit}>{t("paymentMethods.edit")}</DropdownMenuItem>
        {!first && <DropdownMenuItem aria-label={t("paymentMethods.moveUpNamed", { name: method.name })} onSelect={() => onMove("up")}>{t("paymentMethods.moveUp")}</DropdownMenuItem>}
        {!last && <DropdownMenuItem aria-label={t("paymentMethods.moveDownNamed", { name: method.name })} onSelect={() => onMove("down")}>{t("paymentMethods.moveDown")}</DropdownMenuItem>}
        <DropdownMenuItem variant="destructive" aria-label={t("paymentMethods.removeNamed", { name: method.name })} onSelect={onDelete}>{t("paymentMethods.remove")}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </li>;
}
