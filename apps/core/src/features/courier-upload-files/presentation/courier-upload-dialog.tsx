import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download } from "lucide-react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { requestCourierUploadFile, type CourierUploadFile } from "@core/src/features/courier-upload-files/presentation/courier-upload-files-client";

/** Format names are catalog values of the country module, not translated. */
export type CourierUploadFormatOption = Readonly<{ id: string; name: string }>;

const knownErrors = ["FORMAT_NOT_AVAILABLE", "ORDERS_NOT_FOUND", "SERVICE_UNAVAILABLE"] as const;
type KnownError = (typeof knownErrors)[number];
const isKnownError = (code: string): code is KnownError => (knownErrors as readonly string[]).includes(code);

/** Downloads through an attached anchor; the object URL is revoked later so slow browsers can still read it. */
function saveFile({ blob, fileName }: CourierUploadFile) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: fileName });
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

type Props = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderIds: readonly string[];
  formats: readonly CourierUploadFormatOption[];
}>;

export function CourierUploadDialog({ open, onOpenChange, orderIds, formats }: Props) {
  const { t } = useTranslation();
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent closeLabel={t("courierUploads.close")} className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{`${t("courierUploads.title")} · ${t("courierUploads.titleCount", { count: orderIds.length })}`}</DialogTitle>
        <DialogDescription>{t("courierUploads.description")}</DialogDescription>
      </DialogHeader>
      <ExportBody orderIds={orderIds} formats={formats} onClose={() => onOpenChange(false)} />
    </DialogContent>
  </Dialog>;
}

/** Mounted only while the dialog is open, so every opening starts again on the first format. */
function ExportBody({ orderIds, formats, onClose }: Readonly<{ orderIds: readonly string[]; formats: readonly CourierUploadFormatOption[]; onClose: () => void }>) {
  const { t } = useTranslation();
  const [format, setFormat] = useState(formats[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** The effect owns the controller, so a StrictMode remount gets a live one; closing the dialog unmounts this body and cancels an export in flight. */
  useEffect(() => { const current = new AbortController(); controller.current = current; return () => current.abort(); }, []);

  const download = async () => {
    const signal = controller.current!.signal;
    setBusy(true);
    setErrorCode(null);
    const result = await requestCourierUploadFile({ format, orderIds: [...orderIds] }, signal);
    if (signal.aborted) return;
    setBusy(false);
    if (!result.success) return setErrorCode(result.error.code);
    saveFile(result.data);
    onClose();
  };

  return <>
    <Field>
      <FieldLabel id="courier-upload-format">{t("courierUploads.format")}</FieldLabel>
      <RadioGroup aria-labelledby="courier-upload-format" value={format} onValueChange={setFormat} disabled={busy}>
        {formats.map((item) => <FieldLabel key={item.id} htmlFor={`courier-upload-${item.id}`} className="flex items-center gap-3 rounded-[var(--radius-card)] border p-3 font-normal">
          <RadioGroupItem id={`courier-upload-${item.id}`} value={item.id} />{item.name}
        </FieldLabel>)}
      </RadioGroup>
    </Field>
    {errorCode && <Alert variant="destructive"><AlertDescription>{isKnownError(errorCode) ? t(`courierUploads.error.${errorCode}`) : t("courierUploads.error.generic")}</AlertDescription></Alert>}
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onClose}>{t("courierUploads.cancel")}</Button>
      <Button type="button" disabled={busy || format === ""} onClick={() => void download()}><Download data-icon="inline-start" aria-hidden="true" />{t("courierUploads.download")}</Button>
    </DialogFooter>
  </>;
}
