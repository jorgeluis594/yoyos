import { useCallback, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { DiscountState } from "@shared/discounts";
import type { Currency } from "@shared/money";
import { Button } from "@core/app/components/ui/button";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { FieldError, FieldGroup } from "@core/app/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { discountLimits, type DiscountField } from "@core/src/features/discounts/domain/discount";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import type { FreeDeliveryBody } from "@core/src/features/discounts/presentation/discount-actions";
import { freeDeliveryBody, freeDeliveryIssues, verifyFreeDelivery, type FreeDeliveryDraft } from "@core/src/features/discounts/presentation/discount-model";
import { DiscardDialog, FormActions, FormCard, FormHeader, FormLayout, SaveFailure, TextField } from "@core/src/features/discounts/presentation/form-parts";
import { freeDeliverySummary } from "@core/src/features/discounts/presentation/discount-summary";
import { DiscountSummaryCard } from "@core/src/features/discounts/presentation/discount-summary-card";
import { useSaveDiscount } from "@core/src/features/discounts/presentation/use-save-discount";

export type FreeDeliveryFormData = Readonly<{
  freeDelivery: StoredFreeDelivery | null;
  state: DiscountState | null;
  /** The discount a new one starts from. */
  copyOf: StoredFreeDelivery | null;
  zones: readonly Readonly<{ id: string; name: string; enabled: boolean }>[];
  newId: string; today: string; currency: Currency; listPath: string; formPath: string; deliveryPath: string;
}>;

/** A copy keeps everything but the dates: it starts today and has no end. */
export function initialDraft({ freeDelivery, copyOf, today }: FreeDeliveryFormData): FreeDeliveryDraft {
  const source = freeDelivery ?? copyOf;
  if (!source) return { name: "", minimum: "", zones: "all", zoneIds: [], startsOn: today, endsOn: "" };
  return {
    name: source.name, minimum: String(source.minimum), zones: source.zones.kind,
    zoneIds: source.zones.kind === "some" ? source.zones.zoneIds : [],
    startsOn: copyOf ? today : source.startsOn, endsOn: copyOf ? "" : source.endsOn ?? "",
  };
}

export function FreeDeliveryForm({ data }: Readonly<{ data: FreeDeliveryFormData }>) {
  const { t } = useTranslation();
  const { freeDelivery, currency } = data;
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
    <FormHeader title={title} />
    <p className="text-sm text-muted-foreground">{t("discounts.form.noZones")}</p>
    <div><Button asChild><Link to={data.deliveryPath}>{t("discounts.form.goToDelivery")}</Link></Button></div>
  </div>;

  const edit = (change: Partial<FreeDeliveryDraft>) => { setDraft((current) => ({ ...current, ...change })); saving.clearFailure(); };
  const issues = submitted ? freeDeliveryIssues(draft) : {};
  const invalid = (field: DiscountField) => Boolean(issues[field]) || (failure?.code === "INVALID_DISCOUNT" && failure.field === field);
  const errors = {
    name: invalid("name") ? t("discounts.form.errors.name") : undefined,
    minimum: invalid("minimum") ? t("discounts.form.errors.minimum") : undefined,
    zones: failure?.code === "ZONES_UNAVAILABLE" ? t("discounts.form.errors.zonesUnavailable")
      : failure?.code === "ZONES_SWITCHED_OFF" ? t("discounts.form.errors.zonesSwitchedOff") : invalid("zones") ? t("discounts.form.errors.zones") : undefined,
    startsOn: invalid("startsOn") ? t("discounts.form.errors.startsOn") : undefined,
    endsOn: invalid("endsOn") ? t("discounts.form.errors.endsOn") : undefined,
  };

  function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (readOnly || Object.keys(freeDeliveryIssues(draft)).length > 0) return;
    saving.save(freeDeliveryBody(draft, freeDelivery?.id ?? data.newId, freeDelivery?.version ?? null));
  }

  const fieldShown = (failure?.code === "INVALID_DISCOUNT" && failure.field !== undefined) || failure?.code === "ZONES_UNAVAILABLE" || failure?.code === "ZONES_SWITCHED_OFF";
  return <form noValidate onSubmit={submit} className="flex flex-col gap-6">
    <FormHeader title={title} />
    {data.state === "active" && <p className="text-sm text-muted-foreground">{t("discounts.form.activeFreeDeliveryNote")}</p>}
    <FormLayout
      cards={<fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-6">
        <FormCard title={t("discounts.form.condition")}><FieldGroup>
          <TextField id="discount-name" label={t("discounts.form.name")} hint={t("discounts.form.nameHint")} maxLength={discountLimits.name}
            value={draft.name} onChange={(name) => edit({ name })} error={errors.name} />
          <TextField id="discount-minimum" inputMode="decimal" label={t("discounts.form.minimum", { currency })} hint={t("discounts.form.minimumHint")}
            value={draft.minimum} onChange={(minimum) => edit({ minimum })} error={errors.minimum} />
        </FieldGroup></FormCard>
        <FormCard title={t("discounts.form.zones")} titleId="discount-zones-title">
          <div className="flex flex-col gap-2">
            <RadioGroup aria-labelledby="discount-zones-title" value={draft.zones} disabled={readOnly} onValueChange={(zones) => edit({ zones: zones as FreeDeliveryDraft["zones"] })}>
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
          </div>
        </FormCard>
        <FormCard title={t("discounts.form.dates")}>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField id="discount-starts" type="date" label={t("discounts.form.startsOn")} value={draft.startsOn} onChange={(startsOn) => edit({ startsOn })} error={errors.startsOn} />
            <TextField id="discount-ends" type="date" label={t("discounts.form.endsOnOptional")} hint={t("discounts.form.endsOnHint")} min={draft.startsOn || undefined}
              value={draft.endsOn} onChange={(endsOn) => edit({ endsOn })} error={errors.endsOn} />
          </div>
        </FormCard>
      </fieldset>}
      summary={(className) => <DiscountSummaryCard className={className} summary={freeDeliverySummary(draft, currency)} note={t("discounts.summary.freeDeliveryNote")} />}
      end={<>
        <SaveFailure failure={failure} createdPath={saving.createdPath} verifying={saving.verifying} fieldShown={fieldShown} />
        <FormActions listPath={saving.returnPath} readOnly={readOnly} busy={saving.busy} submit={freeDelivery ? t("discounts.form.save") : t("discounts.form.createFreeDelivery")} />
      </>} />
    <DiscardDialog guard={saving.guard} />
  </form>;
}
