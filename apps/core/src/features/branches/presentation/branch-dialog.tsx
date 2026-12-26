import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { maxBranchAddressLength, maxBranches, maxBranchPhoneLength, maxPlaceNameLength, savedPlaceResponseSchema,
  type PlaceBranch, type PlaceWarehouse } from "@shared/contracts/branches";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { placeProblem, type PlaceProblem } from "./place-errors";
import { warehouseChangeLines } from "./warehouse-change";

/** Creates a branch, or edits `branch`; moving it to another warehouse is confirmed first. */
export function BranchDialog({ branch, warehouses, onClose, onSaved, onReload }: Readonly<{
  branch: PlaceBranch | null; warehouses: readonly PlaceWarehouse[]; onClose: () => void; onSaved: (created: boolean) => void; onReload: () => void;
}>) {
  const { t } = useTranslation();
  const [id] = useState(() => branch?.id ?? crypto.randomUUID());
  const [name, setName] = useState(branch?.name ?? "");
  const [address, setAddress] = useState(branch?.address ?? "");
  const [phone, setPhone] = useState(branch?.phone ?? "");
  const [warehouseId, setWarehouseId] = useState<string | null>(branch?.warehouse.id ?? (warehouses.length === 1 ? warehouses[0]!.id : null));
  const [missing, setMissing] = useState({ name: false, warehouse: false });
  const [problem, setProblem] = useState<PlaceProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The select opens inside the dialog, which traps focus and clicks.
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const save = useMutation({ mutationFn: (values: { name: string; address: string; phone: string; warehouseId?: string }) => branch
    ? requestJson(`/api/places/branches/${id}`, savedPlaceResponseSchema, jsonBody("PUT", values))
    : requestJson("/api/places/branches", savedPlaceResponseSchema, jsonBody("POST", { id, ...values })) });
  const busy = save.isPending;
  const chosen = warehouses.find((warehouse) => warehouse.id === warehouseId);
  const items = warehouses.map((warehouse) => ({ value: warehouse.id, label: warehouse.name }));
  const nameError = missing.name ? "places.nameRequired" : problem === "NAME_TAKEN" ? "places.branchNameTaken" : null;

  function send() {
    setConfirming(false);
    // An edit names the warehouse only when the person changed it: another administrator may have moved the branch meanwhile.
    save.mutate({ name, address, phone, ...branch?.warehouse.id === warehouseId ? {} : { warehouseId: warehouseId! } }, {
      onSuccess: () => onSaved(!branch),
      onError: (error) => {
        const code = placeProblem(error);
        setProblem(code);
        if (code === "IN_DOUBT" || code === "LIMIT_REACHED") onReload();
      },
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    const next = { name: !name.trim(), warehouse: !chosen };
    setMissing(next);
    if (next.name || next.warehouse) return;
    if (branch && branch.warehouse.id !== warehouseId) setConfirming(true);
    else send();
  }

  if (confirming && branch && chosen) return <Dialog open onOpenChange={(next) => { if (!next) setConfirming(false); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("places.changeTitle", { branch: branch.name })}</DialogTitle>
        <DialogDescription asChild><div className="flex flex-col gap-2">
          {warehouseChangeLines(branch, chosen).map((line) => <p key={line}>{t(line, { warehouse: chosen.name })}</p>)}
        </div></DialogDescription></DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-touch" onClick={() => setConfirming(false)}>{t("places.changeKeep")}</Button>
        <Button type="button" className="min-h-touch" onClick={send}>{t("places.changeConfirm")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;

  return <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
    <DialogContent ref={setContent} closeLabel={t("places.close")} aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
      <SelectPortalContainer.Provider value={content}>
      <DialogHeader><DialogTitle>{t(branch ? "places.editBranch" : "places.newBranch")}</DialogTitle></DialogHeader>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field invalid={nameError !== null}>
          <FieldLabel htmlFor="branch-name">{t("places.name")}</FieldLabel>
          <Input id="branch-name" autoComplete="off" maxLength={maxPlaceNameLength} value={name} disabled={busy} aria-invalid={nameError !== null || undefined}
            aria-describedby={nameError ? "branch-name-error" : undefined} onChange={(event) => { setName(event.target.value); setMissing((previous) => ({ ...previous, name: false })); setProblem(null); }} />
          {nameError && <FieldError id="branch-name-error">{t(nameError)}</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor="branch-address">{t("places.address")}</FieldLabel>
          <Input id="branch-address" autoComplete="off" maxLength={maxBranchAddressLength} value={address} disabled={busy} onChange={(event) => setAddress(event.target.value)} />
        </Field>
        <Field>
          <FieldLabel htmlFor="branch-phone">{t("places.phone")}</FieldLabel>
          <Input id="branch-phone" type="tel" autoComplete="off" maxLength={maxBranchPhoneLength} value={phone} disabled={busy} onChange={(event) => setPhone(event.target.value)} />
          <FieldDescription>{t("places.ticketHint")}</FieldDescription>
        </Field>
        <Field invalid={missing.warehouse}>
          <FieldLabel htmlFor="branch-warehouse">{t("places.warehouse")}</FieldLabel>
          <Select items={items} value={warehouseId} disabled={busy} onValueChange={(next) => { setWarehouseId(next as string); setMissing((previous) => ({ ...previous, warehouse: false })); }}>
            <SelectTrigger id="branch-warehouse" aria-invalid={missing.warehouse || undefined}><SelectValue placeholder={t("places.selectWarehouse")} /></SelectTrigger>
            <SelectContent><SelectGroup>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectGroup></SelectContent>
          </Select>
          {missing.warehouse && <FieldError>{t("places.warehouseRequired")}</FieldError>}
        </Field>
        {problem && problem !== "NAME_TAKEN" && <Alert variant="destructive" role="alert"><AlertDescription>
          {problem === "LIMIT_REACHED" ? t("places.branchLimit", { max: maxBranches }) : t(problem === "IN_DOUBT" ? "places.inDoubt" : "places.notSaved")}
        </AlertDescription></Alert>}
        <DialogFooter><Button type="submit" className="min-h-touch" disabled={busy}>{t(busy ? "places.saving" : "places.save")}</Button></DialogFooter>
      </form>
      </SelectPortalContainer.Provider>
    </DialogContent>
  </Dialog>;
}
