import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { valuesLeftWithoutVariants, variantLabel } from "@core/src/features/products/presentation/variant-detail-model";

type Product = ProductDetailResponse["product"];
type Variant = Product["variants"][number];

function Removed({ product, variant }: Readonly<{ product: Product; variant: Variant }>) {
  const { t } = useTranslation();
  return <>{valuesLeftWithoutVariants(product, variant).map(({ optionName, valueName, hasPhotos }) =>
    <p key={`${optionName}:${valueName}`} className="text-sm text-muted-foreground">{t(hasPhotos ? "variantDetail.valueRemovedPhotos" : "variantDetail.valueRemoved", { value: valueName, option: optionName })}</p>)}</>;
}

export function DeactivateDialog({ product, variant, pending, onConfirm, onClose }: Readonly<{ product: Product; variant: Variant; pending: boolean; onConfirm: () => void; onClose: () => void }>) {
  const { t } = useTranslation();
  const label = variantLabel(product, variant);
  const lastActive = variant.status === "active" && product.variants.filter((candidate) => candidate.status === "active").length === 1;
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("variantDetail.deactivateTitle", { label })}</DialogTitle><DialogDescription>{t("variantDetail.deactivateBody")}</DialogDescription></DialogHeader>
      {variant.stock > 0 && <Alert variant="warning"><AlertDescription><strong>{t("variantDetail.deactivateStock", { count: variant.stock })}</strong> {t("variantDetail.deactivateStockHelp")}</AlertDescription></Alert>}
      {lastActive && <Alert variant="warning"><AlertDescription>{t("variantDetail.deactivateLast")}</AlertDescription></Alert>}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t("variantDetail.cancel")}</Button>
        <Button type="button" variant="destructive" disabled={pending} onClick={onConfirm}>{t("variantDetail.deactivateConfirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

export function DeleteDialog({ product, variant, pending, onConfirm, onClose }: Readonly<{ product: Product; variant: Variant; pending: boolean; onConfirm: () => void; onClose: () => void }>) {
  const { t } = useTranslation();
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("variantDetail.deleteTitle", { label: variantLabel(product, variant) })}</DialogTitle><DialogDescription>{t("variantDetail.deleteBody")}</DialogDescription></DialogHeader>
      <Removed product={product} variant={variant} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t("variantDetail.deleteKeep")}</Button>
        <Button type="button" variant="destructive" disabled={pending} onClick={onConfirm}>{t("variantDetail.deleteConfirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
