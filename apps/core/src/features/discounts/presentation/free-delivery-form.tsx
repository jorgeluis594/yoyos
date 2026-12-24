import { useCallback, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { DiscountState } from "@shared/discounts";
import type { Currency } from "@shared/money";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { FieldError, FieldGroup, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { discountLimits, type DiscountField } from "@core/src/features/discounts/domain/discount";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import type { FreeDeliveryBody } from "@core/src/features/discounts/presentation/discount-actions";
import { freeDeliveryBody, freeDeliveryIssues, verifyFreeDelivery, type FreeDeliveryDraft } from "@core/src/features/discounts/presentation/discount-model";
import { DiscardDialog, FormActions, FormHeader, SaveFailure, TextField } from "@core/src/features/discounts/presentation/form-parts";
import { useSaveDiscount } from "@core/src/features/discounts/presentation/use-save-discount";

export type FreeDeliveryFormData = Readonly<{
  freeDelivery: StoredFreeDelivery | null;
  state: DiscountState | null;
  zones: readonly Readonly<{ id: string; name: string; enabled: boolean }>[];
  newId: string; today: string; currency: Currency; listPath: string; formPath: string; deliveryPath: string;
}>;

const initialDraft = ({ freeDelivery, today }: FreeDeliveryFormData): FreeDeliveryDraft => freeDelivery ? {
  name: freeDelivery.name, minimum: String(freeDelivery.minimum), zones: freeDelivery.zones.kind,
  zoneIds: freeDelivery.zones.kind === "some" ? freeDelivery.zones.zoneIds : [], startsOn: freeDelivery.startsOn, endsOn: freeDelivery.endsOn ?? "",
} : { name: "", minimum: "", zones: "all", zoneIds: [], startsOn: today, endsOn: "" };

export function FreeDeliveryForm({ data }: Readonly<{ data: FreeDeliveryFormData }>) {
  const { t } = useTranslation();
  const { freeDelivery } = data;
  const [initial] = useState(() => initialDraft(data));
  const [draft, setDraft] = useState(initial);
  const [submitted, setSubmitted] = useState(false);
  const readOnly = data.state === "ended";
  const verify = useCallback((stored: StoredFreeDelivery | null, sent: FreeDeliveryBody) => verifyFreeDelivery(stored, sent), []);
  const saving = useSaveDiscount<FreeDeliveryBody, StoredFreeDelivery>({ kind: "free_delivery", formPath: data.formPath, listPath: data.listPath,
    dirty: !readOnly && JSON.stringify(draft) !== JSON.stringify(initial), verify });
  const { failure } = saving;
  const title = freeDelivery ? t("discounts.form.editFreeDelivery") : t("discounts.form.newFreeDelivery");

  if (data.zones.length === 0) return <div className="flex flex-col gap-6">
    <FormHeader title={title} listPath={data.listPath} />
    <p className="text-sm text-muted-foreground">{t("discounts.form.noZones")}</p>
    <div><Button asChild><Link to={data.deliveryPath}>{t("discounts.form.goToDelivery")}</Link></Button></div>
  </div>;

  const edit = (change: Partial<FreeDeliveryDraft>) => { setDraft((current) => ({ ...current, ...change })); saving.clearFailure(); };
  const issues = submitted ? freeDeliveryIssues(draft) : {};
  const invalid = (field: DiscountField) => Boolean(issues[field]) || (failure?.code === "INVALID_DISCOUNT" && failure.field === field);
  const errors = {
    name: invalid("name") ? t("discounts.form.errors.name") : undefined,
    minimum: invalid("minimum") ? t("discounts.form.errors.minimum") : undefined,
    zones: failure?.code === "ZONES_UNAVAILABLE" ? t("discounts.form.errors.zonesUnavailable") : invalid("zones") ? t("discounts.form.errors.zones") : undefined,
    startsOn: invalid("startsOn") ? t("discounts.form.errors.startsOn") : undefined,
    endsOn: invalid("endsOn") ? t("discounts.form.errors.endsOn") : undefined,
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (readOnly || Object.keys(freeDeliveryIssues(draft)).length > 0) return;
    saving.save(freeDeliveryBody(draft, freeDelivery?.id ?? data.newId, freeDelivery?.version ?? null));
  }

  return <form noValidate onSubmit={submit} className="flex flex-col gap-6">
    <FormHeader title={title} listPath={data.listPath} />
    {data.state === "active" && <p className="text-sm text-muted-foreground">{t("discounts.form.activeFreeDeliveryNote")}</p>}
    <fieldset disabled={readOnly} className="min-w-0">
      <Card><CardContent className="p-4"><FieldGroup>
        <TextField id="discount-name" label={t("discounts.form.name")} hint={t("discounts.form.nameHint")} maxLength={discountLimits.name}
          value={draft.name} onChange={(name) => edit({ name })} error={errors.name} />
        <TextField id="discount-minimum" inputMode="decimal" label={t("discounts.form.minimum", { currency: data.currency })}
          value={draft.minimum} onChange={(minimum) => edit({ minimum })} error={errors.minimum} />
        <FieldSet>
          <FieldLegend variant="label">{t("discounts.form.zones")}</FieldLegend>
          <RadioGroup value={draft.zones} disabled={readOnly} onValueChange={(zones) => edit({ zones: zones as FreeDeliveryDraft["zones"] })}>
            {(["all", "some"] as const).map((kind) => <label key={kind} className="flex min-h-touch items-center gap-3 text-sm">
              <RadioGroupItem value={kind} />{t(kind === "all" ? "discounts.form.allZones" : "discounts.form.someZones")}
            </label>)}
          </RadioGroup>
          {draft.zones === "some" && <div className="flex flex-col pl-7">
            {data.zones.filter((zone) => zone.enabled || draft.zoneIds.includes(zone.id)).map((zone) => <label key={zone.id} className="flex min-h-touch items-center gap-3 text-sm">
              <Checkbox checked={draft.zoneIds.includes(zone.id)} disabled={readOnly} onCheckedChange={(checked) =>
                edit({ zoneIds: checked === true ? [...draft.zoneIds, zone.id] : draft.zoneIds.filter((id) => id !== zone.id) })} />
              {zone.enabled ? zone.name : t("discounts.form.disabledZone", { name: zone.name })}
            </label>)}
          </div>}
          {errors.zones && <FieldError>{errors.zones}</FieldError>}
        </FieldSet>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField id="discount-starts" type="date" label={t("discounts.form.startsOn")} value={draft.startsOn} onChange={(startsOn) => edit({ startsOn })} error={errors.startsOn} />
          <TextField id="discount-ends" type="date" label={t("discounts.form.endsOnOptional")} hint={t("discounts.form.endsOnHint")} min={draft.startsOn || undefined}
            value={draft.endsOn} onChange={(endsOn) => edit({ endsOn })} error={errors.endsOn} />
        </div>
        <p className="text-sm text-muted-foreground">{t("discounts.form.deliveryHint")}</p>
      </FieldGroup></CardContent></Card>
    </fieldset>
    <SaveFailure failure={failure} createdPath={saving.createdPath} verifying={saving.verifying} fieldShown={(failure?.code === "INVALID_DISCOUNT" && failure.field !== undefined) || failure?.code === "ZONES_UNAVAILABLE"} />
    <FormActions listPath={data.listPath} readOnly={readOnly} busy={saving.busy} submit={freeDelivery ? t("discounts.form.save") : t("discounts.form.createFreeDelivery")} />
    <DiscardDialog guard={saving.guard} />
  </form>;
}
