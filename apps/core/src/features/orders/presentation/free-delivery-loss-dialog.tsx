import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import type { FormatAmount } from "@core/src/features/orders/presentation/order-discount-view";
import type { DiscountRefusalDetails } from "@core/src/features/orders/presentation/order-edit-schemas";

export type FreeDeliveryLoss = DiscountRefusalDetails;

/** Saving would charge a delivery that was free: it says why, with core's amounts, and asks before anything is saved. */
export function FreeDeliveryLossDialog({ loss, documentSentence, money, onAccept, onBack }: Readonly<{
  loss: FreeDeliveryLoss;
  /** «Si guardas los cambios, la boleta no cambia.»: said here so there are never two dialogs in a row. */
  documentSentence?: string | null; money: FormatAmount; onAccept: () => void; onBack: () => void;
}>) {
  const { t } = useTranslation();
  const atDestination = loss.reason === "at_destination";
  const amount = (value: FreeDeliveryLoss["total"]) => value ? money(value) : "";
  const body = t(atDestination ? "orderDiscounts.loss.atDestination" : loss.reason === "minimum" ? "orderDiscounts.loss.minimum" : "orderDiscounts.loss.option",
    { products: amount(loss.products), minimum: amount(loss.minimum), delivery: amount(loss.deliveryCharge), total: amount(loss.total) });
  return <Dialog open onOpenChange={(open) => { if (!open) onBack(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("orderDiscounts.loss.title")}</DialogTitle><DialogDescription>{body}</DialogDescription></DialogHeader>
      {documentSentence && <p className="text-sm text-muted-foreground">{documentSentence}</p>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack}>{t("orderDiscounts.loss.back")}</Button>
        <Button type="button" onClick={onAccept}>{t(atDestination ? "orderDiscounts.loss.acceptAtDestination" : "orderDiscounts.loss.accept")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
