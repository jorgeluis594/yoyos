import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";
import type { PhotoField } from "@shared/product-photos";
import type { EditorRow } from "@shared/product-variants";
import { chooserPreselection, photoChoices } from "@shared/variant-photos";

const noneKey = "none";
type Choice = typeof noneKey | string | null;

/** The chooser of the variants table: one photo of the product (or none) for the selected rows; it only reports the choice, the table writes it into the pending edits. */
export function VariantPhotoChooser({ rows, label, field, onApply, onClose }: Readonly<{
  rows: readonly EditorRow[]; label: string; field: PhotoField; onApply: (photoId: string | null) => void; onClose: () => void;
}>) {
  const { t } = useTranslation();
  const choices = photoChoices(field);
  const [choice, setChoice] = useState<Choice>(() => {
    const start = chooserPreselection(rows, choices);
    return start.kind === "photo" ? start.imageId : start.kind === "none" ? noneKey : null;
  });
  const group = useRef<HTMLDivElement>(null);
  const subtitle = rows.length === 1 ? t("productEditor.variantPhoto.forOne", { label }) : t("productEditor.variantPhoto.forMany", { count: rows.length });
  const options: readonly string[] = [noneKey, ...choices.map((candidate) => candidate.imageId)];

  function submit(event: FormEvent) {
    // The dialog renders in a portal, but React still bubbles its events to the product form that owns it.
    event.preventDefault();
    event.stopPropagation();
    if (choice === null) return;
    onApply(choice === noneKey ? null : choice);
    onClose();
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const at = choice === null ? -1 : options.indexOf(choice);
    const next = options[(at + step + options.length) % options.length];
    setChoice(next);
    group.current?.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus();
  }
  const tile = (key: string) => `relative overflow-hidden rounded-md border bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background ${choice === key ? "border-ring ring-2 ring-ring" : "border-border hover:border-ring"}`;
  const tabIndex = (key: string) => (choice === null ? key === noneKey : choice === key) ? 0 : -1;

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent>
      <form onSubmit={submit} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>{t("productEditor.variantPhoto.title")}</DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>
        {choices.length === 0
          ? <p className="text-sm">{t(field.photos.length === 0 ? "productEditor.variantPhoto.empty" : "productEditor.variantPhoto.waiting")}</p>
          : <div ref={group} role="radiogroup" aria-label={t("productEditor.variantPhoto.choices")} onKeyDown={move} className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            <button type="button" role="radio" aria-checked={choice === noneKey} aria-label={t("productEditor.variantPhoto.none")} aria-describedby="variant-photo-none-help" data-choice={noneKey} tabIndex={tabIndex(noneKey)}
              className={`${tile(noneKey)} col-span-3 flex min-h-16 items-center gap-2 p-2 text-left sm:col-span-4`} onClick={() => setChoice(noneKey)}>
              {choice === noneKey && <Check aria-hidden="true" className="size-4 shrink-0" />}
              <span className="grid text-sm"><span className="font-medium">{t("productEditor.variantPhoto.none")}</span><span id="variant-photo-none-help" className="text-muted-foreground">{t("productEditor.variantPhoto.noneHelp")}</span></span>
            </button>
            {choices.map((candidate) => <button key={candidate.imageId} type="button" role="radio" aria-checked={choice === candidate.imageId} data-choice={candidate.imageId} tabIndex={tabIndex(candidate.imageId)}
              aria-label={[t("productPhotos.name", { position: candidate.number, total: candidate.total }), candidate.primary ? t("productPhotos.nameState.primary") : ""].filter(Boolean).join(", ")}
              className={`${tile(candidate.imageId)} aspect-square min-h-16`} onClick={() => setChoice(candidate.imageId)}>
              <ProductImage url={candidate.url} alt="" decoding="async" className="size-full object-cover" />
              {candidate.primary && <span className="absolute left-1 top-1 rounded bg-foreground px-1.5 py-0.5 text-xs font-medium text-background">{t("productPhotos.primary")}</span>}
              {choice === candidate.imageId && <span className="absolute bottom-1 right-1 rounded-full bg-primary p-1 text-primary-foreground"><Check aria-hidden="true" className="size-4" /></span>}
            </button>)}
          </div>}
        {choices.length > 0 && rows.length > 1 && <p className="text-sm text-muted-foreground">{t("productEditor.bulkApplies", { count: rows.length })}</p>}
        <DialogFooter>
          {choices.length === 0
            ? <Button type="button" variant="outline" onClick={onClose}>{t("productEditor.variantPhoto.close")}</Button>
            : <><Button type="button" variant="outline" onClick={onClose}>{t("productEditor.cancel")}</Button>
              <Button type="submit" disabled={choice === null}>{t("productEditor.variantPhoto.apply")}</Button></>}
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
