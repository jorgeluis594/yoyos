import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import type { FormatAmount } from "@core/src/features/orders/presentation/order-discount-view";
import type { DiscountRefusalDetails } from "@core/src/features/orders/presentation/order-edit-schemas";

export type DiscountRefusal = Readonly<{ code: "DISCOUNTS_COVER_PRODUCTS" | "SELLER_DISCOUNT_LIMIT" | "INVALID_DISCOUNT" }> & DiscountRefusalDetails;

/** The text key of a refusal: what core says, and whether a cap is defined. */
function keyOf(refusal: DiscountRefusal) {
  if (refusal.code === "DISCOUNTS_COVER_PRODUCTS") return "covers";
  if (refusal.code === "INVALID_DISCOUNT") return "invalid";
  if (refusal.cause === "weighs_more") return refusal.maximum ? "weighs" : "weighsNone";
  return refusal.maximum ? "given" : "givenNone";
}

/** Core refused a change because of its discounts: nothing was saved and the edit stays. **Quitar descuentos** takes them out of it. */
export function DiscountRefusalDialog({ refusal, money, onRemove, onBack }: Readonly<{ refusal: DiscountRefusal; money: FormatAmount; onRemove: () => void; onBack: () => void }>) {
  const { t } = useTranslation();
  const key = keyOf(refusal);
  const amounts = { maximum: refusal.maximum ? money(refusal.maximum) : "", discounts: refusal.discounts ? money(refusal.discounts) : "" };
  return <Dialog open onOpenChange={(open) => { if (!open) onBack(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t(`orderDiscounts.refusal.${key}.title`)}</DialogTitle><DialogDescription>{t(`orderDiscounts.refusal.${key}.body`, amounts)}</DialogDescription></DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack}>{t("orderDiscounts.refusal.back")}</Button>
        <Button type="button" onClick={onRemove}>{t("orderDiscounts.refusal.remove")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
