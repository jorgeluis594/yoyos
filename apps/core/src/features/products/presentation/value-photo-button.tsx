import { forwardRef } from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, Loader2, TriangleAlert } from "lucide-react";
import type { FieldPhoto, PhotoField } from "@shared/product-photos";
import type { LocalPhoto } from "@core/src/features/products/presentation/use-photo-uploads";

type Kept = Extract<FieldPhoto, { kind: "saved" | "uploaded" }>;
const isKept = (photo: FieldPhoto): photo is Kept => photo.kind === "saved" || photo.kind === "uploaded";

/** What the row shows of a value's photos: the first one that stays, how many there are and what went wrong with them. */
export function valuePhotoSummary(field: PhotoField | undefined) {
  const photos = (field?.photos ?? []).filter((photo) => !isKept(photo) || !photo.marked);
  const first = photos[0];
  return {
    count: photos.length,
    first,
    uploading: photos.some((photo) => photo.kind === "uploading"),
    failed: photos.filter((photo) => photo.kind === "failed").length,
    rejected: photos.filter((photo) => isKept(photo) && photo.rejected).length,
  };
}

type Props = Readonly<{
  valueId: string;
  /** The value's typed name; empty while the seller has not named it. */
  name: string;
  field: PhotoField | undefined;
  previews: Readonly<Record<string, LocalPhoto>>;
  disabled?: boolean;
  onOpen: () => void;
}>;

/** The square next to a value's text field: opens «Fotos de Rojo» and tells at a glance how many photos it has and whether any needs attention. */
export const ValuePhotoButton = forwardRef<HTMLButtonElement, Props>(function ValuePhotoButton({ valueId, name, field, previews, disabled, onOpen }, ref) {
  const { t } = useTranslation();
  const summary = valuePhotoSummary(field);
  const shown = name.trim() === "" ? t("productValuePhotos.thisValue") : name.trim();
  const problems = summary.failed + summary.rejected;
  const base = summary.count === 0 ? t("productValuePhotos.buttonNone", { name: shown })
    : summary.failed > 0 ? t("productValuePhotos.buttonFailed", { name: shown, count: summary.failed })
    : summary.rejected > 0 ? t("productValuePhotos.buttonRejected", { name: shown })
    : t("productValuePhotos.buttonCount", { name: shown, count: summary.count });
  const label = summary.uploading ? t("productValuePhotos.buttonUploading", { label: base }) : base;
  const first = summary.first;
  const src = first ? (isKept(first) ? first.url : previews[first.key]?.previewUrl ?? first.previewUrl) : null;
  return <button ref={ref} type="button" data-value-photo={valueId} aria-label={label} disabled={disabled} onClick={onOpen}
    className={`relative inline-flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-md text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:opacity-50 sm:size-8 ${summary.count === 0 ? "border-2 border-dashed border-muted-foreground/50 hover:border-primary hover:text-foreground" : "border border-border bg-muted"}`}>
    {summary.count === 0 && <ImagePlus aria-hidden="true" className="size-4" />}
    {src && <img src={src} alt="" decoding="async" className="size-full object-cover" />}
    {summary.count > 0 && <span aria-hidden="true" className="absolute bottom-0 right-0 rounded-tl bg-foreground px-1 text-xs font-medium leading-tight text-background">{summary.count}</span>}
    {summary.uploading && <Loader2 aria-hidden="true" className="absolute left-0.5 top-0.5 size-3.5 animate-spin rounded-full bg-background text-foreground motion-reduce:animate-none" />}
    {problems > 0 && <TriangleAlert aria-hidden="true" className="absolute right-0.5 top-0.5 size-3.5 rounded-full bg-background text-destructive" />}
  </button>;
});
