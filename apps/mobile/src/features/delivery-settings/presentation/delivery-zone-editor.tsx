import { useEffect, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { getPeruDepartment, getPeruDistrict, getPeruProvince, peruAreaEntries, selectPeruArea, type PeruArea } from "@shared/peru-geography";
import { searchPeruPlaces } from "@shared/peru-place-search";
import { zoneDraft, zoneInput, type ZoneErrors, type ZoneInput } from "@mobile/features/delivery-settings/application/delivery-settings";
import type { SaveStatus } from "@mobile/features/delivery-settings/presentation/use-instant-delivery-settings";
import { overlapMessage, provinceLabel, titleCase, zoneOverlaps } from "@mobile/components/zone-entries";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { ListRow } from "@mobile/components/ui/list-row";
import { useTheme } from "@mobile/hooks/use-theme";

const maxResults = 6;
/** What a search result and a chip say: «Miraflores · distrito, Lima». */
export function placeLabel(area: PeruArea, t: TFunction) {
  if (area.kind === "department") return t("placeDepartment", { name: titleCase(getPeruDepartment(area.code)?.name ?? area.code) });
  if (area.kind === "province") {
    const province = getPeruProvince(area.code);
    return t("placeProvince", { name: provinceLabel(area.code, province?.name ?? area.code), department: titleCase(getPeruDepartment(province?.departmentCode ?? "")?.name ?? "") });
  }
  const district = getPeruDistrict(area.code);
  const province = district && getPeruProvince(district.provinceCode);
  return t("placeDistrict", { name: titleCase(district?.name ?? area.code), province: province ? provinceLabel(province.code, province.name) : "" });
}

/** The outcome of saving from an editor that keeps it open: unanswered, changed elsewhere or refused. */
export function EditorStatus({ status, onRetry, fieldsMarked }: Readonly<{ status: SaveStatus; onRetry: () => void; fieldsMarked: boolean }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  if (status.kind === "idle" || status.kind === "saving" || status.kind === "saved" || status.target !== "editor") return null;
  const message = status.kind === "doubt" ? "saveUnconfirmed" : status.kind === "conflict" ? "saveConflict" : fieldsMarked ? null : "saveRefused";
  return message === null ? null : <View style={styles.section}>
    <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t(message)}</ThemedText>
    {status.kind === "doubt" ? <Button variant="secondary" onPress={onRetry}>{t("retrySave")}</Button> : null}
  </View>;
}

export function DeliveryZoneEditor({ zone, zones, status, locked, onSave, onRetry, onCancel, onDirtyChange }: Readonly<{
  zone: ZoneWithOptionsContract | null; zones: readonly ZoneWithOptionsContract[]; status: SaveStatus; locked: boolean;
  onSave: (input: ZoneInput) => void; onRetry: () => void; onCancel: () => void; onDirtyChange: (dirty: boolean) => void;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [initial] = useState(() => zoneDraft(zone));
  const [draft, setDraft] = useState(initial);
  const [query, setQuery] = useState("");
  const [invalid, setInvalid] = useState<ZoneErrors>({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const results = searchPeruPlaces(query, maxResults);
  const refused = status.kind === "refused" && status.target === "editor" && status.error.code === "INVALID_DELIVERY_ZONE" ? status.error.field : undefined;
  const errors: ZoneErrors = { ...invalid, ...(refused === "name" ? { name: "nameRequired" } : refused ? { places: "placesRequired" } : {}) };
  const overlaps = zoneOverlaps(draft.places, zones, zone?.id ?? null);
  const submit = () => {
    const result = zoneInput(draft);
    if ("errors" in result) { setInvalid(result.errors); return; }
    setInvalid({});
    onSave(result.input);
  };

  return <View style={styles.section}>
    <Field invalid={!!errors.name} disabled={locked} required><FieldLabel>{t("zonesName")}</FieldLabel>
      <Input accessibilityLabel={t("zonesName")} maxLength={120} value={draft.name} onChangeText={name => setDraft({ ...draft, name })} />
      {errors.name ? <FieldError>{t(errors.name)}</FieldError> : null}
    </Field>
    <Field invalid={!!errors.places} disabled={locked}><FieldLabel>{t("zonesPlaces")}</FieldLabel>
      <View style={styles.chips}>{peruAreaEntries(draft.places).map(entry => {
        const label = placeLabel(entry, t);
        return <Button key={`${entry.kind}-${entry.code}`} variant="outline" disabled={locked} accessibilityLabel={t("zoneDistrictRemove", { name: label })}
          onPress={() => setDraft({ ...draft, places: selectPeruArea(draft.places, entry, false) })}>{`${label}  ×`}</Button>;
      })}</View>
      <Input accessibilityLabel={t("placeSearch")} placeholder={t("placeSearch")} value={query} onChangeText={setQuery} />
      {errors.places ? <FieldError>{t(errors.places)}</FieldError> : null}
    </Field>
    {results.map(place => <ListRow key={`${place.kind}-${place.code}`} title={placeLabel(place, t)} trailing={<View />}
      onPress={() => { if (!locked) { setDraft({ ...draft, places: selectPeruArea(draft.places, place, true) }); setQuery(""); } }} />)}
    {query.trim().length >= 2 && results.length === 0 ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("placeNoResults")}</ThemedText> : null}
    {overlaps.length > 0 ? <ThemedText type="small" accessibilityRole="alert">{overlapMessage(overlaps, t)}</ThemedText> : null}
    <View style={styles.toggle}><ThemedText style={styles.label}>{t("zonesActiveSwitch")}</ThemedText>
      <Switch accessibilityLabel={t("zonesActiveSwitch")} value={draft.enabled} disabled={locked} trackColor={{ true: theme.primary }} onValueChange={enabled => setDraft({ ...draft, enabled })} /></View>
    <EditorStatus status={status} onRetry={onRetry} fieldsMarked={!!refused} />
    <Button disabled={locked} loading={status.kind === "saving"} onPress={submit}>{t("zonesSave")}</Button>
    <Button variant="ghost" disabled={status.kind === "saving"} onPress={onCancel}>{t("cancelEdit")}</Button>
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 12 }, chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 }, label: { flex: 1 } });
