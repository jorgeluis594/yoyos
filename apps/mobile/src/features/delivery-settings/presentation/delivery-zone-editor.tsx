import { useEffect, useState } from "react";
import { StyleSheet, Switch, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { zoneDraft, zoneInput, type ZoneErrors, type ZoneInput } from "@mobile/features/delivery-settings/application/delivery-settings";
import type { SaveStatus } from "@mobile/features/delivery-settings/presentation/use-instant-delivery-settings";
import { overlapMessage, zoneOverlaps } from "@mobile/components/zone-entries";
import { usePlaces } from "@mobile/components/places";
import { AreaSelector } from "@mobile/components/area-selector";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";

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
  // The editor only opens from the options, which a country without a catalog does not read.
  const locations = usePlaces()!;
  const [initial] = useState(() => zoneDraft(zone, locations));
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<ZoneErrors>({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const refused = status.kind === "refused" && status.target === "editor" && status.error.code === "INVALID_DELIVERY_ZONE" ? status.error.field : undefined;
  const errors: ZoneErrors = { ...invalid, ...(refused === "name" ? { name: "nameRequired" } : refused ? { places: "placesRequired" } : {}) };
  const overlaps = zoneOverlaps(draft.places, zones, zone?.id ?? null, locations);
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
    <AreaSelector value={draft.places} disabled={locked} error={errors.places ? t(errors.places) : undefined} onChange={places => setDraft(current => ({ ...current, places }))} />
    {overlaps.length > 0 ? <ThemedText type="small" accessibilityRole="alert">{overlapMessage(overlaps, t)}</ThemedText> : null}
    <View style={styles.toggle}><ThemedText style={styles.label}>{t("zonesActiveSwitch")}</ThemedText>
      <Switch accessibilityLabel={t("zonesActiveSwitch")} value={draft.enabled} disabled={locked} trackColor={{ true: theme.primary }} onValueChange={enabled => setDraft({ ...draft, enabled })} /></View>
    <EditorStatus status={status} onRetry={onRetry} fieldsMarked={!!refused} />
    <Button disabled={locked} loading={status.kind === "saving"} onPress={submit}>{t("zonesSave")}</Button>
    <Button variant="ghost" disabled={status.kind === "saving"} onPress={onCancel}>{t("cancelEdit")}</Button>
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 12 },
  toggle: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 }, label: { flex: 1 } });
