import { useCallback, useRef, useState, type ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { deliverySettings } from "@mobile/features/delivery-settings/composition";
import { coverageWarnings, pickupOf, pickupStore, settingsRequest, type PickupField } from "@mobile/features/delivery-settings/application/delivery-settings";
import { useDeliverySettings, type DeliverySettingsState, type SaveStatus, type SaveTarget } from "@mobile/features/delivery-settings/presentation/use-instant-delivery-settings";
import { DeliveryZonesSection } from "@mobile/features/delivery-settings/presentation/delivery-zones-section";
import { usePlaces } from "@mobile/components/places";
import { DeliveryZoneEditor, EditorStatus } from "@mobile/features/delivery-settings/presentation/delivery-zone-editor";
import { DeliveryOptionEditor } from "@mobile/features/delivery-settings/presentation/delivery-option-editor";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useTheme } from "@mobile/hooks/use-theme";

const pickupMaxLength = { name: 120, address: 500, instructions: 1000 } as const;
const pickupLabels = { name: "pickupName", address: "pickupAddress", instructions: "pickupInstructions" } as const;

/** The one editor open at a time. */
type Editor =
  | Readonly<{ kind: "pickup"; activating: boolean }>
  | Readonly<{ kind: "zone"; zoneId: string | null }>
  | Readonly<{ kind: "option"; zoneId: string; optionId: string | null }>;

/** The save state of one method, under its description. */
function RowStatus({ target, status, onRetry, onReload }: Readonly<{ target: SaveTarget; status: SaveStatus; onRetry: () => void; onReload: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const current = status.kind === "saving" ? status.operation.target : status.kind === "idle" ? null : status.target;
  if (current !== target) return null;
  if (status.kind === "saving" || status.kind === "saved")
    return <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t(status.kind === "saving" ? "rowSaving" : "rowSaved")}</ThemedText>;
  const message = status.kind === "doubt" ? "saveUnconfirmed" : status.kind === "conflict" ? "saveConflict" : "saveRefused";
  return <View style={styles.heading}><ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t(message)}</ThemedText>
    {status.kind === "doubt" ? <><Button variant="secondary" onPress={onRetry}>{t("retrySave")}</Button>
      <Button variant="ghost" onPress={onReload}>{t("reloadDeliverySettings")}</Button></> : null}</View>;
}

function PickupEditor({ point, status, locked, onSave, onRetry, onCancel, onDirtyChange }: Readonly<{
  point: DeliverySettingsResponse["store"]["pickupPoint"]; status: SaveStatus; locked: boolean;
  onSave: (draft: Record<PickupField, string>) => void; onRetry: () => void; onCancel: () => void; onDirtyChange: (dirty: boolean) => void;
}>) {
  const { t } = useTranslation();
  const [initial] = useState(() => pickupOf(point));
  const [draft, setDraft] = useState(initial);
  const [missing, setMissing] = useState<readonly string[]>([]);
  return <View style={styles.editor}>
    <FieldGroup>{(["name", "address", "instructions"] as const).map(name => <Field key={name} invalid={missing.includes(name)} disabled={locked} required={name !== "instructions"}>
      <FieldLabel>{t(pickupLabels[name])}</FieldLabel>
      <Input accessibilityLabel={t(pickupLabels[name])} maxLength={pickupMaxLength[name]} multiline={name !== "name"} value={draft[name]}
        onChangeText={value => {
          const next = { ...draft, [name]: value };
          setDraft(next);
          onDirtyChange(JSON.stringify(next) !== JSON.stringify(initial));
        }} />
      {missing.includes(name) ? <FieldError>{t("fieldRequired")}</FieldError> : null}
    </Field>)}</FieldGroup>
    <EditorStatus status={status} onRetry={onRetry} fieldsMarked={false} />
    <Button disabled={locked} loading={status.kind === "saving"} onPress={() => {
      const result = pickupStore(draft, true);
      if ("missing" in result) { setMissing(result.missing); return; }
      setMissing([]);
      onSave(draft);
    }}>{t("pickupSave")}</Button>
    <Button variant="ghost" disabled={status.kind === "saving"} onPress={onCancel}>{t("cancelEdit")}</Button>
  </View>;
}

/** Zones and options are edited on their own sheet; going back with changes asks first. */
function EditorSheet({ title, onClose, children }: Readonly<{ title: string; onClose: () => void; children: ReactNode }>) {
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
    <ThemedView style={styles.page}><SafeAreaView style={styles.page}>
      <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
          <ThemedText type="subtitle" accessibilityRole="header">{title}</ThemedText>
          {children}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView></ThemedView>
  </Modal>;
}

/** Which editor is open, and the question asked before its unsaved changes are lost. */
function useEditor(data: DeliverySettingsState) {
  const { t } = useTranslation();
  const navigation = useNavigation();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dirty, setDirty] = useState(false);
  // Each opening mounts a fresh editor. The ref tells a late answer whether its editor is still the open one.
  const [key, setKey] = useState(0);
  const opened = useRef(0);
  const confirmDiscard = useCallback((discard: () => void) => showConfirmation({ title: t("settingsLeaveTitle"), confirmLabel: t("settingsLeaveConfirm"),
    cancelLabel: t("settingsLeaveStay"), destructive: true, onConfirm: discard }), [t]);
  const show = (next: Editor | null) => { opened.current += 1; setKey(opened.current); setDirty(false); setEditor(next); data.dismiss(); };
  const guarded = (next: Editor | null) => {
    if (data.status.kind === "saving") return;
    if (dirty) confirmDiscard(() => show(next));
    else show(next);
  };
  usePreventRemove(dirty, ({ data: event }) => confirmDiscard(() => navigation.dispatch(event.action)));
  /** Closes without asking, unless another editor was opened while the save that asks for it was answered. */
  const closer = () => { const number = opened.current; return () => { if (opened.current === number) { setDirty(false); setEditor(null); } }; };
  /** Turning store pickup on without a point: an open pickup editor keeps what was typed. */
  const activatePickup = () => editor?.kind === "pickup" ? setEditor({ kind: "pickup", activating: true }) : guarded({ kind: "pickup", activating: true });
  return { editor, key, setDirty, activatePickup, open: guarded, close: () => guarded(null), cancel: () => show(null), closer };
}

export default function DeliverySettingsScreen() {
  const { t } = useTranslation();
  const { state } = useAccess();
  const theme = useTheme();
  const company = state.status === "ready" ? state.company : null;
  const locations = usePlaces();
  const data = useDeliverySettings(company?.id ?? "", locations);
  const { settings, options, status, busy } = data;
  const editing = useEditor(data);
  const scroll = useRef<ScrollView>(null);
  const zonesTop = useRef(0);
  const goToZones = () => scroll.current?.scrollTo({ y: zonesTop.current, animated: true });
  if (!company) return null;
  if (!settings) return data.loading ? <ScreenState status="loading" title={t("loadingDeliverySettings")} />
    : <ScreenState status="error" title={t("deliverySettingsLoadError")} onRetry={data.reload} />;

  const { editor } = editing;
  const warnings = options && locations ? coverageWarnings(options, { home: settings.home.enabled, agency: settings.agency.enabled }, locations) : null;
  const pending = status.kind === "saving" ? status.operation : null;
  const checked = (target: "store" | "home" | "agency") => pending?.target === target && pending.pending !== undefined ? pending.pending : settings[target].enabled;
  const point = settings.store.pickupPoint;

  const toggleStore = (enabled: boolean) => {
    // Store pickup needs a saved point: its fields open and it turns on when they are saved.
    if (enabled && !point) { editing.activatePickup(); return; }
    if (point) data.change({ method: "store", store: { enabled, pickupPoint: point } });
  };
  const savePickup = (draft: Record<PickupField, string>, activating: boolean) => {
    const result = pickupStore(draft, activating || settings.store.enabled);
    if ("missing" in result) return;
    const request = settingsRequest(settings, { method: "store", store: result.store });
    data.save({ target: "editor", send: () => deliverySettings.save(request), done: editing.closer() });
  };

  const methodCard = (target: "store" | "home" | "agency", title: string, label: string, children: ReactNode) =>
    <View style={[styles.section, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
      <View style={styles.toggle}><View style={[styles.label, styles.heading]}><ThemedText type="subtitle" accessibilityRole="header">{title}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">{label}</ThemedText></View>
        <Switch accessibilityLabel={label} value={checked(target)} disabled={busy} hitSlop={10} trackColor={{ true: theme.primary }}
          onValueChange={enabled => target === "store" ? toggleStore(enabled) : data.change({ method: target, enabled })} /></View>
      <RowStatus target={target} status={status} onRetry={data.retry} onReload={data.reload} />
      {children}
    </View>;
  const coverage = (method: "home" | "agency") => warnings?.[method] ? <View style={styles.heading}>
    <ThemedText type="small" themeColor="textSecondary">{t(method === "home" ? "zonesMissingHome" : "zonesMissingAgency")}</ThemedText>
    <Button variant="ghost" onPress={goToZones}>{t("goToZones")}</Button></View> : null;

  const zone = editor && editor.kind !== "pickup" ? options?.zones.find(value => value.id === editor.zoneId) ?? null : null;
  const option = editor?.kind === "option" ? zone?.options.find(value => value.id === editor.optionId) ?? null : null;
  const locked = busy;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={Platform.OS === "ios" ? ["top", "left", "right", "bottom"] : ["top", "left", "right"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView ref={scroll} style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.heading}><ThemedText type="title" accessibilityRole="header">{t("deliverySettingsTitle")}</ThemedText>
        <ThemedText themeColor="textSecondary">{t("deliverySettingsDescription")}</ThemedText></View>
      {data.loadFailed ? <View style={styles.heading}><ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("deliverySettingsLoadError")}</ThemedText>
        <Button variant="secondary" disabled={data.loading || status.kind === "saving"} onPress={data.reload}>{t("reloadDeliverySettings")}</Button></View> : null}
      <ThemedText type="subtitle" accessibilityRole="header">{t("methodsTitle")}</ThemedText>
      {methodCard("store", t("pickupStoreTitle"), t("pickupEnabled"), editor?.kind === "pickup"
        ? <>{editor.activating ? <ThemedText type="small" themeColor="textSecondary">{t("pickupActivate")}</ThemedText> : null}
          <PickupEditor key={editing.key} point={point} status={status} locked={locked} onDirtyChange={editing.setDirty} onRetry={data.retry} onCancel={editing.cancel}
            onSave={draft => savePickup(draft, editor.activating)} /></>
        : <View style={styles.heading}>
          {point ? <ThemedText type="small">{`${point.name} · ${point.address}`}</ThemedText> : <ThemedText type="small" themeColor="textSecondary">{t("pickupHint")}</ThemedText>}
          <Button variant="secondary" disabled={busy} accessibilityLabel={t("pickupEditNamed")} onPress={() => editing.open({ kind: "pickup", activating: false })}>{t("pickupEdit")}</Button>
        </View>)}
      {methodCard("home", t("homeDeliveryTitle"), t("homeDeliveryEnabled"), coverage("home"))}
      {methodCard("agency", t("agencyDeliveryTitle"), t("agencyDeliveryEnabled"), coverage("agency"))}
      {options ? <View onLayout={event => { zonesTop.current = event.nativeEvent.layout.y; }}>
        <DeliveryZonesSection options={options} disabled={busy}
          onEditZone={zoneId => editing.open({ kind: "zone", zoneId })}
          onEditOption={(zoneId, optionId) => editing.open({ kind: "option", zoneId, optionId })} /></View> : null}
    </ScrollView>
    </KeyboardAvoidingView>
    {options && editor?.kind === "zone" ? <EditorSheet title={t(editor.zoneId === null ? "zonesAdd" : "zonesEdit")} onClose={editing.close}>
      <DeliveryZoneEditor key={editing.key} zone={zone} zones={options.zones} status={status} locked={locked} onDirtyChange={editing.setDirty}
        onRetry={data.retry} onCancel={editing.cancel} onSave={input => {
          const request = { ...input, expectedVersion: options.version };
          const before = new Set(options.zones.map(value => value.id));
          data.save({ target: "editor", send: () => deliverySettings.saveZone(locations!, editor.zoneId, request), done: editing.closer(),
            stored: editor.zoneId === null ? fresh => fresh.zones.some(value => !before.has(value.id) && value.name === request.name) : undefined });
        }} />
    </EditorSheet> : null}
    {options && editor?.kind === "option" && zone ? <EditorSheet title={t(editor.optionId === null ? "optionAdd" : "optionEditTitle")} onClose={editing.close}>
      <DeliveryOptionEditor key={editing.key} zone={zone} option={option} couriers={options.couriers} currency={options.currency} status={status} locked={locked}
        onDirtyChange={editing.setDirty} onRetry={data.retry} onCancel={editing.cancel} onEdit={data.dismiss} onSave={(input, method) => {
          const request = { ...input, expectedVersion: options.version };
          const { zoneId, optionId } = editor;
          data.save({ target: "editor", done: editing.closer(),
            send: () => optionId === null ? deliverySettings.createOption(locations!, zoneId, { ...request, method }) : deliverySettings.saveOption(locations!, optionId, request) });
        }} />
    </EditorSheet> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { padding: 16, gap: 24, paddingBottom: 24, width: "100%", maxWidth: 640, alignSelf: "center" },
  heading: { gap: 8 }, editor: { gap: 12 }, section: { gap: 16, padding: 16, borderWidth: 1, borderRadius: 8 }, toggle: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 }, label: { flex: 1 } });
