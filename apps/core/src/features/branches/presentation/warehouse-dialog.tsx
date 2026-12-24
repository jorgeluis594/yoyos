import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useMutation } from "@tanstack/react-query";
import { maxPlaceNameLength, maxWarehouses, savedPlaceResponseSchema, type PlaceWarehouse } from "@shared/contracts/branches";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { placeProblem, type PlaceProblem } from "./place-errors";

/** Creates a warehouse, or renames `warehouse`. The id of a new one is kept while the dialog is open, so repeating creates one. */
export function WarehouseDialog({ warehouse, onClose, onSaved, onReload }: Readonly<{
  warehouse: PlaceWarehouse | null; onClose: () => void; onSaved: (created: boolean) => void; onReload: () => void;
}>) {
  const { t } = useTranslation();
  const [id] = useState(() => warehouse?.id ?? crypto.randomUUID());
  const [name, setName] = useState(warehouse?.name ?? "");
  const [unnamed, setUnnamed] = useState(false);
  const [problem, setProblem] = useState<PlaceProblem | null>(null);
  const save = useMutation({ mutationFn: () => warehouse
    ? requestJson(`/api/places/warehouses/${id}`, savedPlaceResponseSchema, jsonBody("PUT", { name }))
    : requestJson("/api/places/warehouses", savedPlaceResponseSchema, jsonBody("POST", { id, name })) });
  const nameError = unnamed ? "places.nameRequired" : problem === "NAME_TAKEN" ? "places.warehouseNameTaken" : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.isPending) return;
    setProblem(null);
    if (!name.trim()) { setUnnamed(true); return; }
    save.mutate(undefined, {
      onSuccess: () => onSaved(!warehouse),
      onError: (error) => {
        const code = placeProblem(error);
        setProblem(code);
        if (code === "IN_DOUBT" || code === "LIMIT_REACHED") onReload();
      },
    });
  }

  return <Dialog open onOpenChange={(next) => { if (!next && !save.isPending) onClose(); }}>
    <DialogContent closeLabel={t("places.close")} aria-describedby={undefined}>
      <DialogHeader><DialogTitle>{t(warehouse ? "places.editWarehouse" : "places.newWarehouse")}</DialogTitle></DialogHeader>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field invalid={nameError !== null}>
          <FieldLabel htmlFor="warehouse-name">{t("places.name")}</FieldLabel>
          <Input id="warehouse-name" autoComplete="off" maxLength={maxPlaceNameLength} value={name} disabled={save.isPending} aria-invalid={nameError !== null || undefined}
            aria-describedby={nameError ? "warehouse-name-error" : undefined} onChange={(event) => { setName(event.target.value); setUnnamed(false); setProblem(null); }} />
          {nameError && <FieldError id="warehouse-name-error">{t(nameError)}</FieldError>}
        </Field>
        {problem && problem !== "NAME_TAKEN" && <Alert variant="destructive" role="alert"><AlertDescription>
          {problem === "LIMIT_REACHED" ? t("places.warehouseLimit", { max: maxWarehouses }) : t(problem === "IN_DOUBT" ? "places.inDoubt" : "places.notSaved")}
        </AlertDescription></Alert>}
        <DialogFooter><Button type="submit" className="min-h-touch" disabled={save.isPending}>{t(save.isPending ? "places.saving" : "places.save")}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
