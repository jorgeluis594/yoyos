import { useEffect, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { DeliveryOptionsResponse, ZoneOptionContract, ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { transitDayChoices, type DispatchWeekday, type TransitDays } from "@shared/dispatch-days";
import { newOptionDraft, optionDraft, optionInput, weekdays, type OptionDraft, type OptionErrors,
  type DeliverySettingsError, type OptionInput } from "@mobile/features/delivery-settings/application/delivery-settings";
import type { SaveStatus } from "@mobile/features/delivery-settings/presentation/use-instant-delivery-settings";
import { EditorStatus } from "@mobile/features/delivery-settings/presentation/delivery-zone-editor";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { Field, FieldDescription, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { useTheme } from "@mobile/hooks/use-theme";

/** Core's field refusals, shown like the ones found before sending. */
function refusedErrors(error: DeliverySettingsError, draft: OptionDraft): OptionErrors {
  if (error.code !== "INVALID_DELIVERY_OPTION") return {};
  if (error.field === "name") return draft.method === "agency" ? { courierId: "nameTaken" } : { name: error.reason === "name_taken" ? "nameTaken" : "nameRequired" };
  if (error.field === "courierId") return { courierId: error.reason === "courier_unavailable" ? "noAgencies" : "courierRequired" };
  if (error.field === "price") return { price: error.reason === "required" ? "priceRequired" : "amountInvalid" };
  if (error.field === "extraFee") return { extraFee: "feeIncomplete" };
  return error.field === "dispatch" ? { dispatch: "amountInvalid" } : {};
}

export function DeliveryOptionEditor({ zone, option, couriers, currency, status, locked, onSave, onRetry, onCancel, onDirtyChange, onEdit }: Readonly<{
  zone: ZoneWithOptionsContract; option: ZoneOptionContract | null; couriers: DeliveryOptionsResponse["couriers"]; currency: DeliveryOptionsResponse["currency"];
  status: SaveStatus; locked: boolean; onSave: (input: OptionInput, method: OptionDraft["method"]) => void; onRetry: () => void; onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void; onEdit: () => void;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [initial] = useState(() => option ? optionDraft(option) : newOptionDraft(couriers));
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<OptionErrors>({});
  const [feeOpen, setFeeOpen] = useState(() => initial.feeName !== "" || initial.feeAmount !== "");
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  // The name the last save sent: a taken name is about that one, not about what is being typed.
  const [sentName, setSentName] = useState("");
  const change = (next: Partial<OptionDraft>) => {
    // Core's refusal was about what was sent; it goes once that changes.
    if (status.kind === "refused") onEdit();
    setDraft(current => ({ ...current, ...next }));
  };
  const refused = status.kind === "refused" && status.target === "editor" ? refusedErrors(status.error, draft) : {};
  const errors: OptionErrors = { ...invalid, ...refused };
  const amountError = (error: OptionErrors[keyof OptionErrors]) => error ? t(error === "amountInvalid" ? "rateAmountInvalid" : error) : null;
  // The saved courier stays listed even without agencies, so its name shows.
  const savedCourierId = option?.method === "agency" ? option.courierId : null;
  const choices = couriers.filter(courier => courier.selectable || courier.id === savedCourierId);
  const courier = couriers.find(value => value.id === draft.courierId);
  const courierUnavailable = draft.method === "agency" && (choices.length === 0 || (courier !== undefined && !courier.selectable));
  const toggleDay = (day: DispatchWeekday) =>
    // Kept in week order, so unmarking a day and marking it again is not a change.
    change({ weekdays: weekdays.filter(value => value === day ? !draft.weekdays.includes(value) : draft.weekdays.includes(value)) });
  const toggleEnabled = (enabled: boolean) => {
    if (enabled && draft.method === "agency" && draft.courierId === null) { setInvalid(current => ({ ...current, courierId: "courierRequired" })); return; }
    change({ enabled });
  };
  const submit = () => {
    setSentName(draft.name.trim());
    const result = optionInput(draft, { zone, saved: option, couriers, currency });
    if ("errors" in result) { setInvalid(result.errors); return; }
    setInvalid({});
    onSave(result.input, draft.method);
  };
  const paidAtDestination = (label: string, value: boolean, onValueChange: (value: boolean) => void) => <View style={styles.toggle}>
    <ThemedText style={styles.label}>{t("optionPaidAtDestination")}</ThemedText>
    <Switch accessibilityLabel={label} value={value} disabled={locked} trackColor={{ true: theme.primary }} onValueChange={onValueChange} /></View>;

  return <View style={styles.section}>
    {option ? <ThemedText themeColor="textSecondary">{t(option.method === "home" ? "optionHome" : "optionAgency")}</ThemedText>
      : <ChipGroup accessibilityLabel={t("optionMethod")} value={draft.method} disabled={locked}
        options={[{ value: "home", label: t("optionHome") }, { value: "agency", label: t("optionAgency") }]}
        onValueChange={method => { setInvalid({}); change({ method: method === "agency" ? "agency" : "home" }); }} />}
    {draft.method === "home" ? <Field invalid={!!errors.name} disabled={locked} required><FieldLabel>{t("optionHomeName")}</FieldLabel>
      <Input accessibilityLabel={t("optionHomeName")} maxLength={120} value={draft.name} onChangeText={name => change({ name })} />
      {errors.name ? <FieldError>{t(errors.name, { name: sentName })}</FieldError> : null}
    </Field> : <Field invalid={!!errors.courierId} disabled={locked} required><FieldLabel>{t("optionCourier")}</FieldLabel>
      {choices.length > 0 ? <OptionSelector testID="option-courier" allowEmpty={false} value={draft.courierId}
        options={choices.map(({ id, name }) => ({ value: id, label: name }))} onValueChange={courierId => { setInvalid(current => ({ ...current, courierId: undefined })); change({ courierId }); }} /> : null}
      {courierUnavailable && !errors.courierId ? <FieldDescription>{t("noAgencies")}</FieldDescription> : null}
      {errors.courierId ? <FieldError>{t(errors.courierId, { name: courier?.name ?? "" })}</FieldError> : null}
    </Field>}
    <Field invalid={!!errors.price} disabled={locked} required={!draft.paidAtDestination}><FieldLabel>{t("zonesPrice")}</FieldLabel>
      <Input accessibilityLabel={t("zonesPrice")} keyboardType="decimal-pad" value={draft.amount} onChangeText={amount => change({ amount })} />
      <FieldDescription>{t("zonesPriceHint")}</FieldDescription>
      {errors.price ? <FieldError>{amountError(errors.price)}</FieldError> : null}
    </Field>
    {paidAtDestination(t("optionPaidAtDestination"), draft.paidAtDestination, value => change({ paidAtDestination: value }))}
    <ThemedText type="small" themeColor="textSecondary">{t("optionPaidAtDestinationHint")}</ThemedText>
    <Field invalid={!!errors.dispatch}><FieldLabel>{t("dispatchDays")}</FieldLabel>
      <View style={styles.days}>{weekdays.map(day => <View key={day} style={styles.day}>
        <Button variant={draft.weekdays.includes(day) ? "default" : "outline"} selected={draft.weekdays.includes(day)} disabled={locked}
          accessibilityLabel={t(`dayName_${day}`)} onPress={() => toggleDay(day)}>{t(`dayShort_${day}`)}</Button>
      </View>)}</View>
      {errors.dispatch ? <FieldError>{t("saveRefused")}</FieldError> : null}
    </Field>
    {draft.weekdays.length > 0 ? <Field disabled={locked}><FieldLabel>{t("transitTime")}</FieldLabel>
      <OptionSelector testID="option-transit" allowEmpty={false} value={String(draft.transitDays)}
        options={transitDayChoices.map(days => ({ value: String(days), label: days === 0 ? t("transitSameDay") : t("transitDaysCount", { count: days }) }))}
        onValueChange={value => { if (value !== null) change({ transitDays: Number(value) as TransitDays }); }} />
    </Field> : null}
    {feeOpen || errors.extraFee ? <View style={[styles.fee, { borderColor: theme.input }]}>
      <ThemedText type="small" accessibilityRole="header" style={styles.name}>{t("extraFeeTitle")}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">{t("extraFeeHint")}</ThemedText>
      <Field disabled={locked}><FieldLabel>{t("extraFeeName")}</FieldLabel>
        <Input accessibilityLabel={t("extraFeeName")} placeholder={t("extraFeeNamePlaceholder")} maxLength={40} value={draft.feeName} onChangeText={feeName => change({ feeName })} /></Field>
      <Field invalid={!!errors.extraFee} disabled={locked}><FieldLabel>{t("extraFeeAmount")}</FieldLabel>
        <Input accessibilityLabel={t("extraFeeAmount")} keyboardType="decimal-pad" value={draft.feeAmount} onChangeText={feeAmount => change({ feeAmount })} />
        {errors.extraFee ? <FieldError>{amountError(errors.extraFee)}</FieldError> : null}</Field>
      {paidAtDestination(t("extraFeePaidAtDestinationName"), draft.feePaidAtDestination, value => change({ feePaidAtDestination: value }))}
      <ThemedText type="small" themeColor="textSecondary">{t("extraFeePaidAtDestinationHint")}</ThemedText>
    </View> : <Button variant="ghost" disabled={locked} onPress={() => setFeeOpen(true)}>{t("extraFeeAdd")}</Button>}
    {option ? <View style={styles.toggle}><ThemedText style={styles.label}>{t("optionActive")}</ThemedText>
      <Switch accessibilityLabel={t("optionActive")} value={draft.enabled} disabled={locked} trackColor={{ true: theme.primary }} onValueChange={toggleEnabled} /></View> : null}
    <EditorStatus status={status} onRetry={onRetry} fieldsMarked={Object.keys(refused).length > 0} />
    <Button disabled={locked} loading={status.kind === "saving"} onPress={submit}>{t("optionSave")}</Button>
    <Button variant="ghost" disabled={status.kind === "saving"} onPress={onCancel}>{t("cancelEdit")}</Button>
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 12 }, toggle: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 }, label: { flex: 1 },
  // Four per row on a phone: seven buttons of at least 44 pt do not fit in one.
  days: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, day: { flexBasis: "22%", flexGrow: 1, maxWidth: 72, minWidth: 64 },
  fee: { borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth, paddingVertical: 12, gap: 8 }, name: { fontWeight: "600" } });
