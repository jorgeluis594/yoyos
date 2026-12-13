import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileSpreadsheet } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { CourierUploadDialog, type CourierUploadFormatOption } from "@core/src/features/courier-upload-files/presentation/courier-upload-dialog";
import { courierUploadMaxOrders } from "@core/src/features/courier-upload-files/presentation/schemas";

type Props = Readonly<{ orderIds: readonly string[]; formats: readonly CourierUploadFormatOption[] }>;

/** Renders nothing when the company's country has no formats. Above the limit it is disabled and says why. */
export function CourierUploadButton({ orderIds, formats }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  if (formats.length === 0) return null;
  const overLimit = orderIds.length > courierUploadMaxOrders;
  return <>
    {overLimit && <span className="self-center text-xs text-muted-foreground">{t("courierUploads.limit", { max: courierUploadMaxOrders })}</span>}
    <Button type="button" variant="outline" className="min-h-control max-md:min-h-touch" disabled={overLimit} onClick={() => setOpen(true)}>
      <FileSpreadsheet data-icon="inline-start" aria-hidden="true" />{t("courierUploads.export")}
    </Button>
    <CourierUploadDialog open={open} onOpenChange={setOpen} orderIds={orderIds} formats={formats} />
  </>;
}
