import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { maxBranches, maxWarehouses, placesResponseSchema, type PlaceBranch, type PlaceWarehouse } from "@shared/contracts/branches";
import { requestJson } from "@core/app/lib/request";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Card } from "@core/app/components/ui/card";
import { PageHeader } from "@core/app/components/ui/page-header";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { SuccessToast } from "@core/app/components/ui/toast";
import { BranchDialog } from "./branch-dialog";
import { WarehouseDialog } from "./warehouse-dialog";

type Open = Readonly<{ kind: "branch"; branch: PlaceBranch | null } | { kind: "warehouse"; warehouse: PlaceWarehouse | null }>;

/** «Sucursales»: the client side of `/api/places`. The loader only checks the permission and the feature. */
export function BranchesScreen({ adjustmentPath }: { adjustmentPath: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<Open | null>(null);
  const [toast, setToast] = useState<Readonly<{ id: number; text: string }> | null>(null);
  const [secondPlace, setSecondPlace] = useState(false);
  const list = useQuery({ queryKey: ["places"], queryFn: ({ signal }) => requestJson("/api/places", placesResponseSchema, { signal }) });
  const places = list.data;
  const reload = () => void list.refetch();

  function saved(kind: Open["kind"], created: boolean) {
    // The second branch or warehouse is when an installed app stops being enough.
    if (created && (kind === "branch" ? places?.branches : places?.warehouses)?.length === 1) setSecondPlace(true);
    setToast((previous) => ({ id: (previous?.id ?? 0) + 1, text: t(kind === "branch" ? "places.branchSaved" : "places.warehouseSaved") }));
    setOpen(null);
    reload();
  }

  const fullBranches = (places?.branches.length ?? 0) >= maxBranches;
  const fullWarehouses = (places?.warehouses.length ?? 0) >= maxWarehouses;
  return <div className="flex flex-col gap-6">
    <PageHeader><PageHeader.Heading><PageHeader.Title>{t("places.title")}</PageHeader.Title>
      <PageHeader.Description>{t("places.description")}</PageHeader.Description></PageHeader.Heading></PageHeader>

    {secondPlace && <Alert><AlertDescription>{t("places.updateApp")}</AlertDescription></Alert>}
    {list.isPending && <div role="status" aria-label={t("places.loading")} className="flex flex-col gap-3">
      {[0, 1, 2].map((key) => <Skeleton key={key} className="h-20 w-full" />)}</div>}
    {list.isError && !places && <Alert variant="destructive" className="flex flex-col items-start gap-2">
      <AlertDescription>{t("places.loadError")}</AlertDescription>
      <Button type="button" variant="outline" className="min-h-touch" onClick={reload}>{t("places.retry")}</Button></Alert>}

    {places && <>
      <section aria-labelledby="places-branches" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="places-branches" className="text-lg font-semibold">{t("places.branches")}</h2>
          <Button type="button" variant="outline" className="min-h-touch" disabled={fullBranches} onClick={() => setOpen({ kind: "branch", branch: null })}>{t("places.newBranch")}</Button>
        </div>
        {fullBranches && <p className="text-sm text-muted-foreground">{t("places.branchLimit", { max: maxBranches })}</p>}
        <Card className="overflow-hidden"><ul aria-labelledby="places-branches" className="divide-y divide-border">
          {places.branches.map((branch) => <li key={branch.id} className="flex items-start justify-between gap-4 px-4 py-4 sm:px-5">
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="break-words text-base font-semibold">{branch.name}</p>
                {branch.isMain && <Badge variant="secondary">{t("places.receivesOnline")}</Badge>}
              </div>
              {[branch.address, branch.phone].map((detail, index) => detail && <p key={index} className="break-words text-sm text-muted-foreground">{detail}</p>)}
              <p className="break-words text-sm text-muted-foreground">{t("places.warehouseOf", { name: branch.warehouse.name })}</p>
            </div>
            <Button type="button" variant="outline" className="min-h-touch shrink-0" aria-label={t("places.editNamed", { name: branch.name })}
              onClick={() => setOpen({ kind: "branch", branch })}>{t("places.edit")}</Button>
          </li>)}
        </ul></Card>
      </section>

      <section aria-labelledby="places-warehouses" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="places-warehouses" className="text-lg font-semibold">{t("places.warehouses")}</h2>
          <Button type="button" className="min-h-touch" disabled={fullWarehouses} onClick={() => setOpen({ kind: "warehouse", warehouse: null })}>{t("places.newWarehouse")}</Button>
        </div>
        {fullWarehouses && <p className="text-sm text-muted-foreground">{t("places.warehouseLimit", { max: maxWarehouses })}</p>}
        <Card className="overflow-hidden"><ul aria-labelledby="places-warehouses" className="divide-y divide-border">
          {places.warehouses.map((warehouse) => <li key={warehouse.id} className="flex items-start justify-between gap-4 px-4 py-4 sm:px-5">
            <div className="flex min-w-0 flex-col gap-1">
              <p className="break-words text-base font-semibold">{warehouse.name}</p>
              <p className="break-words text-sm text-muted-foreground">{warehouse.branches.join(" · ") || t("places.unused")}</p>
            </div>
            <Button type="button" variant="outline" className="min-h-touch shrink-0" aria-label={t("places.editNamed", { name: warehouse.name })}
              onClick={() => setOpen({ kind: "warehouse", warehouse })}>{t("places.edit")}</Button>
          </li>)}
        </ul></Card>
        {places.warehouses.some((warehouse) => !warehouse.hasMovements) && <div className="flex flex-col items-start gap-2 text-sm text-muted-foreground">
          <p>{t("places.zeroNotice")}</p>
          <Button asChild variant="outline" className="min-h-touch"><Link to={adjustmentPath}>{t("places.newAdjustment")}</Link></Button>
        </div>}
      </section>
    </>}

    {open?.kind === "branch" && <BranchDialog branch={open.branch} warehouses={places?.warehouses ?? []} onClose={() => setOpen(null)} onReload={reload}
      onSaved={(created) => saved("branch", created)} />}
    {open?.kind === "warehouse" && <WarehouseDialog warehouse={open.warehouse} onClose={() => setOpen(null)} onReload={reload}
      onSaved={(created) => saved("warehouse", created)} />}
    {toast && <SuccessToast key={toast.id} open onOpenChange={(next) => { if (!next) setToast(null); }}>{toast.text}</SuccessToast>}
  </div>;
}
