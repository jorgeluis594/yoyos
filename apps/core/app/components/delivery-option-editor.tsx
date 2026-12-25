import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CreateDeliveryOptionRequest, DeliveryOptionsApiError, DeliveryOptionsResponse, ZoneOptionContract, ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { transitDayChoices, type DispatchWeekday, type TransitDays } from "@shared/dispatch-days";
import { parseDeliveryPrice } from "@core/src/features/delivery-settings/domain/delivery-price";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Switch } from "@core/app/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";
import { EditorStatus } from "@core/app/components/delivery-zone-editor";
import type { SaveStatus } from "@core/app/components/use-instant-delivery-settings";

export type OptionDraft = Readonly<{ method: "home" | "agency"; name: string; courierId: string | null; amount: string; paidAtDestination: boolean;
  weekdays: readonly DispatchWeekday[]; transitDays: TransitDays; feeName: string; feeAmount: string; feePaidAtDestination: boolean; enabled: boolean }>;
export type OptionErrors = Readonly<Partial<Record<"name" | "courierId" | "price" | "extraFee",
  "nameRequired" | "nameTaken" | "courierRequired" | "noAgencies" | "priceRequired" | "amountInvalid" | "feeIncomplete">>>;
/** What a save of one option sends, without the version it edits. `method` only travels in a new one. */
export type OptionInput = Omit<CreateDeliveryOptionRequest, "expectedVersion" | "method">;

export const weekdays: readonly DispatchWeekday[] = [1, 2, 3, 4, 5, 6, 7];

/** A new option dispatches Monday to Friday with one day of transit; it takes the only courier there is. */
export function newOptionDraft(couriers: DeliveryOptionsResponse["couriers"]): OptionDraft {
  const selectable = couriers.filter(courier => courier.selectable);
  return { method: "home", name: "", courierId: selectable.length === 1 ? selectable[0]!.id : null, amount: "", paidAtDestination: false,
    weekdays: [1, 2, 3, 4, 5], transitDays: 1, feeName: "", feeAmount: "", feePaidAtDestination: false, enabled: true };
}

export function optionDraft(option: ZoneOptionContract): OptionDraft {
  return { method: option.method, name: option.name, courierId: option.method === "agency" ? option.courierId : null,
    amount: option.price === null ? "" : String(option.price.amount), paidAtDestination: option.deliveryPayment === "at_destination",
    weekdays: option.dispatch?.weekdays ?? [], transitDays: option.dispatch?.transitDays ?? 1,
    feeName: option.extraFee?.name ?? "", feeAmount: option.extraFee ? String(option.extraFee.amount.amount) : "",
    feePaidAtDestination: option.extraFee?.payment === "at_destination", enabled: option.enabled };
}

/** The typed amount, or null when it is not one with up to two decimals. */
function amountOf(text: string, currency: DeliveryOptionsResponse["currency"]): number | null {
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(text.trim())) return null;
  const amount = Number(text.trim().replace(",", "."));
  return parseDeliveryPrice({ amount, currency }, currency).success ? amount : null;
}

/** The rules core applies, checked before sending so each error shows next to its field. `saved` is null for a new option. */
export function optionInput(draft: OptionDraft, context: Readonly<{ zone: ZoneWithOptionsContract; saved: ZoneOptionContract | null;
  couriers: DeliveryOptionsResponse["couriers"]; currency: DeliveryOptionsResponse["currency"] }>): Readonly<{ input: OptionInput } | { errors: OptionErrors }> {
  const { zone, saved, couriers, currency } = context;
  const errors: { -readonly [Field in keyof OptionErrors]: OptionErrors[Field] } = {};
  const taken = (name: string) => zone.options.some(option => option.id !== saved?.id && option.name.toLowerCase() === name.toLowerCase());
  const name = draft.name.trim();
  if (draft.method === "home") {
    if (!name) errors.name = "nameRequired";
    else if (taken(name)) errors.name = "nameTaken";
  } else {
    const savedCourierId = saved?.method === "agency" ? saved.courierId : null;
    const courier = couriers.find(value => value.id === draft.courierId);
    if (draft.courierId === null) { if (!saved || draft.enabled) errors.courierId = "courierRequired"; }
    else if (draft.courierId !== savedCourierId) {
      if (!courier?.selectable) errors.courierId = "noAgencies";
      else if (taken(courier.name)) errors.courierId = "nameTaken";
    }
  }
  const empty = draft.amount.trim() === "";
  const price = empty ? null : amountOf(draft.amount, currency);
  if (empty && !draft.paidAtDestination) errors.price = "priceRequired";
  else if (!empty && price === null) errors.price = "amountInvalid";
  const feeName = draft.feeName.trim();
  const fee = draft.feeAmount.trim() === "" ? 0 : amountOf(draft.feeAmount, currency);
  if (fee === null) errors.extraFee = "amountInvalid";
  else if ((feeName === "") !== (fee === 0)) errors.extraFee = "feeIncomplete";
  if (Object.keys(errors).length > 0) return { errors };
  return { input: {
    ...(draft.method === "home" ? { name } : draft.courierId === null ? {} : { courierId: draft.courierId }),
    enabled: draft.enabled, price: price === null ? null : { amount: price, currency },
    deliveryPayment: draft.paidAtDestination ? "at_destination" : "prepaid",
    extraFee: fee ? { name: feeName, amount: { amount: fee, currency }, payment: draft.feePaidAtDestination ? "at_destination" : "prepaid" } : null,
    dispatch: draft.weekdays.length === 0 ? null : { weekdays: [...draft.weekdays], transitDays: draft.transitDays },
  } };
}

/** Core's field refusals, shown like the ones found before sending. */
function refusedErrors(error: DeliveryOptionsApiError | undefined, draft: OptionDraft): OptionErrors {
  if (error?.code !== "INVALID_DELIVERY_OPTION") return {};
  if (error.field === "name") return draft.method === "agency" ? { courierId: "nameTaken" } : { name: error.reason === "name_taken" ? "nameTaken" : "nameRequired" };
  if (error.field === "courierId") return { courierId: error.reason === "courier_unavailable" ? "noAgencies" : "courierRequired" };
  if (error.field === "price") return { price: error.reason === "required" ? "priceRequired" : "amountInvalid" };
  return error.field === "extraFee" ? { extraFee: "feeIncomplete" } : {};
}

export function DeliveryOptionEditor({ zone, option, couriers, currency, status, locked, onSave, onRetry, onCancel, onDirtyChange, onEdit }: Readonly<{
  zone: ZoneWithOptionsContract; option: ZoneOptionContract | null; couriers: DeliveryOptionsResponse["couriers"]; currency: DeliveryOptionsResponse["currency"];
  status: SaveStatus; locked: boolean; onSave: (input: OptionInput, method: OptionDraft["method"]) => void; onRetry: () => void; onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void; onEdit: () => void;
}>) {
  const { t } = useTranslation();
  const id = useId();
  const [initial] = useState(() => option ? optionDraft(option) : newOptionDraft(couriers));
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<OptionErrors>({});
  const [feeOpen, setFeeOpen] = useState(() => initial.feeName !== "" || initial.feeAmount !== "");
  // The name the last save sent: a taken name is about that one, not about what is being typed.
  const [sentName, setSentName] = useState("");
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const change = (next: Partial<OptionDraft>) => {
    // Core's refusal was about what was sent; it goes once that changes.
    if (status.kind === "refused") onEdit();
    setDraft(current => ({ ...current, ...next }));
  };
  const refused = status.kind === "refused" ? refusedErrors(status.error, draft) : {};
  const errors: OptionErrors = { ...invalid, ...refused };
  const errorText = (error: OptionErrors[keyof OptionErrors]) => error && <FieldError>{t(`deliveryZones.errors.${error}`, { name: sentName })}</FieldError>;
  // The saved courier stays listed even without agencies, so its name shows.
  const savedCourierId = option?.method === "agency" ? option.courierId : null;
  const choices = couriers.filter(courier => courier.selectable || courier.id === savedCourierId);
  const courier = couriers.find(value => value.id === draft.courierId);
  const courierUnavailable = draft.method === "agency" && (choices.length === 0 || (courier !== undefined && !courier.selectable));
  const toggleEnabled = (enabled: boolean) => {
    if (enabled && draft.method === "agency" && draft.courierId === null) { setInvalid(current => ({ ...current, courierId: "courierRequired" })); return; }
    change({ enabled });
  };
  const submit = () => {
    setSentName(draft.method === "home" ? draft.name.trim() : courier?.name ?? "");
    const result = optionInput(draft, { zone, saved: option, couriers, currency });
    if ("errors" in result) { setInvalid(result.errors); return; }
    setInvalid({});
    onSave(result.input, draft.method);
  };
  const transitItems = transitDayChoices.map(days => ({ value: String(days), label: days === 0 ? t("deliveryZones.transitSameDay") : t("deliveryZones.transitDays", { count: days }) }));
  const switchRow = (name: string, label: string, value: boolean, onChange: (value: boolean) => void, hint?: string, accessibleName?: string) =>
    <Field orientation="horizontal">
      <Switch id={`${id}-${name}`} checked={value} disabled={locked} onCheckedChange={onChange} aria-label={accessibleName} aria-describedby={hint ? `${id}-${name}-hint` : undefined} />
      <div className="flex flex-col gap-1"><FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
        {hint && <FieldDescription id={`${id}-${name}-hint`}>{hint}</FieldDescription>}</div>
    </Field>;

  return <form noValidate aria-label={t(option ? "deliveryZones.editOption" : "deliveryZones.newOption")} className="flex min-w-0 flex-col gap-4 rounded-[var(--radius-card)] border border-border p-4"
    onSubmit={event => { event.preventDefault(); submit(); }}>
    {option ? <p className="text-sm font-semibold">{t(`deliveryZones.method.${option.method}`)}</p>
      : <ToggleGroup type="single" variant="outline" value={draft.method} disabled={locked} aria-label={t("deliveryZones.optionMethod")}
        onValueChange={method => { if (method) { setInvalid({}); change({ method: method === "agency" ? "agency" : "home" }); } }}>
        {(["home", "agency"] as const).map(method => <ToggleGroupItem key={method} value={method} className="min-h-touch px-4">{t(`deliveryZones.method.${method}`)}</ToggleGroupItem>)}
      </ToggleGroup>}
    {draft.method === "home" ? <Field invalid={!!errors.name} disabled={locked}>
      <FieldLabel htmlFor={`${id}-name`}>{t("deliveryZones.optionName")}</FieldLabel>
      <Input id={`${id}-name`} disabled={locked} autoFocus maxLength={120} value={draft.name} aria-invalid={!!errors.name} onChange={event => change({ name: event.target.value })} />
      {errorText(errors.name)}
    </Field> : <Field invalid={!!errors.courierId} disabled={locked}>
      <FieldLabel htmlFor={`${id}-courier`}>{t("deliveryZones.courier")}</FieldLabel>
      {choices.length > 0 && <Select items={choices.map(({ id: value, name }) => ({ value, label: name }))} value={draft.courierId} disabled={locked}
        onValueChange={courierId => { setInvalid(current => ({ ...current, courierId: undefined })); change({ courierId: courierId as string | null }); }}>
        <SelectTrigger id={`${id}-courier`} aria-invalid={!!errors.courierId}><SelectValue placeholder={t("deliveryZones.courierPlaceholder")} /></SelectTrigger>
        <SelectContent>{choices.map(choice => <SelectItem key={choice.id} value={choice.id}>{choice.name}</SelectItem>)}</SelectContent>
      </Select>}
      {courierUnavailable && !errors.courierId && <FieldDescription>{t("deliveryZones.noAgencies")}</FieldDescription>}
      {errorText(errors.courierId)}
    </Field>}
    <Field invalid={!!errors.price} disabled={locked}>
      <FieldLabel htmlFor={`${id}-price`}>{t("deliveryZones.price")}</FieldLabel>
      <Input id={`${id}-price`} disabled={locked} inputMode="decimal" value={draft.amount} aria-required={!draft.paidAtDestination} aria-invalid={!!errors.price}
        aria-describedby={`${id}-price-hint`} onChange={event => change({ amount: event.target.value })} />
      <FieldDescription id={`${id}-price-hint`}>{t("deliveryZones.priceHint")}</FieldDescription>
      {errorText(errors.price)}
    </Field>
    {switchRow("destination", t("deliveryZones.paidAtDestination"), draft.paidAtDestination, value => change({ paidAtDestination: value }), t("deliveryZones.paidAtDestinationHint"))}
    <div className="flex min-w-0 flex-col gap-2">
      <span id={`${id}-days`} data-slot="label" className="text-sm font-medium">{t("deliveryZones.dispatchDays")}</span>
      <ToggleGroup type="multiple" variant="outline" aria-labelledby={`${id}-days`} disabled={locked} className="w-full flex-wrap" value={draft.weekdays.map(String)}
        // Kept in week order, so unmarking a day and marking it again is not a change.
        onValueChange={days => change({ weekdays: weekdays.filter(day => days.includes(String(day))) })}>
        {weekdays.map(day => <ToggleGroupItem key={day} value={String(day)} className="min-h-touch min-w-touch" aria-label={t(`deliveryZones.dayName.d${day}`)}>{t(`deliveryZones.dayShort.d${day}`)}</ToggleGroupItem>)}
      </ToggleGroup>
    </div>
    {draft.weekdays.length > 0 && <Field disabled={locked}>
      <FieldLabel htmlFor={`${id}-transit`}>{t("deliveryZones.transitTime")}</FieldLabel>
      <Select items={transitItems} value={String(draft.transitDays)} disabled={locked} onValueChange={value => { if (value !== null) change({ transitDays: Number(value) as TransitDays }); }}>
        <SelectTrigger id={`${id}-transit`}><SelectValue /></SelectTrigger>
        <SelectContent>{transitItems.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
    </Field>}
    {feeOpen || errors.extraFee ? <div role="group" aria-labelledby={`${id}-fee-title`} className="flex min-w-0 flex-col gap-4 border-y border-border py-4">
      <div className="flex flex-col gap-1"><h4 id={`${id}-fee-title`} className="text-sm font-semibold">{t("deliveryZones.extraFee.title")}</h4>
        <FieldDescription>{t("deliveryZones.extraFee.hint")}</FieldDescription></div>
      <Field disabled={locked}><FieldLabel htmlFor={`${id}-fee-name`}>{t("deliveryZones.extraFee.name")}</FieldLabel>
        <Input id={`${id}-fee-name`} disabled={locked} maxLength={40} placeholder={t("deliveryZones.extraFee.namePlaceholder")} value={draft.feeName} onChange={event => change({ feeName: event.target.value })} /></Field>
      <Field invalid={!!errors.extraFee} disabled={locked}><FieldLabel htmlFor={`${id}-fee-amount`}>{t("deliveryZones.extraFee.amount")}</FieldLabel>
        <Input id={`${id}-fee-amount`} disabled={locked} inputMode="decimal" value={draft.feeAmount} aria-invalid={!!errors.extraFee} onChange={event => change({ feeAmount: event.target.value })} />
        {errorText(errors.extraFee)}</Field>
      {switchRow("fee-destination", t("deliveryZones.paidAtDestination"), draft.feePaidAtDestination, value => change({ feePaidAtDestination: value }),
        t("deliveryZones.extraFee.paidAtDestinationHint"), t("deliveryZones.extraFee.paidAtDestinationName"))}
    </div> : <Button type="button" variant="ghost" className="self-start max-md:min-h-touch" disabled={locked} onClick={() => setFeeOpen(true)}>{t("deliveryZones.extraFee.add")}</Button>}
    {option && switchRow("active", t("deliveryZones.optionActive"), draft.enabled, toggleEnabled)}
    <EditorStatus status={status} onRetry={onRetry} fieldsMarked={Object.keys(refused).length > 0} />
    <div className="flex flex-wrap gap-3">
      <Button type="submit" className="max-md:min-h-touch" disabled={locked}>{t(status.kind === "saving" ? "deliverySettings.saving" : "deliveryZones.saveOption")}</Button>
      <Button type="button" variant="ghost" className="max-md:min-h-touch" disabled={status.kind === "saving"} onClick={onCancel}>{t("deliveryZones.cancel")}</Button>
    </div>
  </form>;
}
