import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ProductPhotosField, usePhotoFieldController, type FieldStore } from "@core/src/features/products/presentation/product-photos-field";
import type { PhotoUploads } from "@core/src/features/products/presentation/use-photo-uploads";
import type { PhotoField } from "@shared/product-photos";

/**
 * «Fotos de Rojo»: the product's «Fotos» box over one value's working copy. It has no «Listo» and no «Cancelar»: closing returns to the option editor,
 * where the changes wait for its «Listo».
 */
export function ValuePhotosDialog({ valueId, name, store, uploads, onClose }: Readonly<{ valueId: string; name: string; store: FieldStore; uploads: PhotoUploads; onClose: () => void }>) {
  const { t } = useTranslation();
  const controller = usePhotoFieldController(store, uploads);
  const field: PhotoField = store.get();
  const shown = name.trim() === "" ? t("productValuePhotos.thisValue") : name.trim();
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md"
      onCloseAutoFocus={(event) => { event.preventDefault(); document.querySelector<HTMLElement>(`[data-value-photo="${valueId}"]`)?.focus(); }}>
      <DialogHeader>
        <DialogTitle>{name.trim() === "" ? t("productValuePhotos.dialogTitleNameless") : t("productValuePhotos.dialogTitle", { name: name.trim() })}</DialogTitle>
        <DialogDescription>{t("productValuePhotos.dialogHint")}</DialogDescription>
      </DialogHeader>
      <ProductPhotosField photos={{ ...controller, field }} ids={`value-photos-${valueId}`} hint={t("productValuePhotos.hint", { name: shown })} list={t("productValuePhotos.list", { name: shown })} />
      <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t("productValuePhotos.close")}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
