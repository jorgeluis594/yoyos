import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useRevalidator } from "react-router";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { rememberBranch, type SaleBranchChoice, type SaleBranchOption } from "@core/src/features/branches/presentation/selected-branch-cookie";

/**
 * The branch a screen is selling in. It starts in the one the loader chose and from then on changes only when the person picks another:
 * a later read brings new options, never a new branch, even when the one held is no longer among them.
 */
export function useSaleBranch(choice: SaleBranchChoice) {
  const options = choice.kind === "branches" ? choice.options : [];
  const chosen = choice.kind === "branches" ? options.find((option) => option.id === choice.chosenId) ?? null : null;
  const [held, setHeld] = useState<SaleBranchOption | null>(chosen);
  if (held === null && chosen !== null) setHeld(chosen);
  const current = held ?? chosen;
  const branch = choice.kind === "off" || current === null ? null : options.find((option) => option.id === current.id) ?? current;
  const choose = (branchId: string) => {
    const picked = options.find((option) => option.id === branchId);
    if (choice.kind !== "branches" || !picked) return;
    rememberBranch(choice.userId, branchId);
    setHeld(picked);
  };
  /** Nothing can be sold until there is a branch, unless the feature is off. */
  return { branch, choose, ready: choice.kind === "off" || branch !== null };
}

function BranchButtons({ options, chosenId, onChoose }: Readonly<{ options: readonly SaleBranchOption[]; chosenId: string | null; onChoose: (id: string) => void }>) {
  return <div className="flex flex-col gap-2">
    {options.map((option) => <Button key={option.id} type="button" variant={option.id === chosenId ? "default" : "outline"} aria-pressed={option.id === chosenId}
      className="min-h-control justify-start" onClick={() => onChoose(option.id)}>{option.name}</Button>)}
  </div>;
}

/**
 * «Sucursal: X» with **Cambiar** when there is more than one; the question while none is chosen; and why there is none to choose.
 * With the feature off it says nothing.
 */
export function SaleBranch({ choice, branch, onChoose, disabled = false }: Readonly<{
  choice: SaleBranchChoice; branch: SaleBranchOption | null; onChoose: (branchId: string) => void; disabled?: boolean;
}>) {
  const { t } = useTranslation();
  const revalidator = useRevalidator();
  const [open, setOpen] = useState(false);
  if (choice.kind === "off") return null;
  if (choice.kind === "none") return <Alert><AlertDescription className="flex flex-col gap-1">
    <span>{t("saleBranch.none")}</span><span>{t("saleBranch.noneHint")}</span></AlertDescription></Alert>;
  if (choice.kind === "unavailable") return <Alert variant="destructive" className="flex flex-col items-start gap-2">{t("saleBranch.loadError")}
    <Button type="button" variant="outline" size="sm" disabled={revalidator.state !== "idle"} onClick={() => void revalidator.revalidate()}>{t("saleBranch.retry")}</Button></Alert>;
  if (branch === null) return <section className="flex max-w-form flex-col gap-3">
    <h2 className="text-lg font-semibold">{t("saleBranch.choose")}</h2>
    <BranchButtons options={choice.options} chosenId={null} onChoose={onChoose} />
  </section>;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span className="font-medium">{t("saleBranch.current", { branch: branch.name })}</span>
    {choice.options.some((option) => option.id !== branch.id) && <Button type="button" variant="link" className="px-1 max-md:min-h-touch" disabled={disabled} onClick={() => setOpen(true)}>{t("saleBranch.change")}</Button>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{t("saleBranch.choose")}</DialogTitle></DialogHeader>
        <BranchButtons options={choice.options} chosenId={branch.id} onChoose={(id) => { setOpen(false); if (id !== branch.id) onChoose(id); }} />
      </DialogContent>
    </Dialog>
  </div>;
}
