import { useCallback, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import type { ReplyMode, ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import { parseKeyword, type KeywordError } from "@shared/reply-keyword";
import { pauseInputOf, pauseMinutesOf, type PauseInput, type PauseUnit } from "@shared/reply-pause";
import { useMessageCount, useReplySettings, type MessageCountState } from "@mobile/features/automatic-replies/presentation/use-reply-settings";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useToast } from "@mobile/components/ui/toast";
import { useTheme } from "@mobile/hooks/use-theme";

const modes = [{ value: "off", label: "repliesOff" }, { value: "takes_order", label: "repliesTakesOrder" }, { value: "attends", label: "repliesAttends" }] as const;

/** Why an option cannot be chosen, or, for the one in force, that its number is gone. «Apagado» never has a reason. */
function reasonOf(mode: ReplyMode, settings: ReplySettingsResponse) {
  if (mode === "off") return null;
  const availability = settings.modes[mode];
  if (availability === undefined || availability === "available") return null;
  if (availability === "store_link_required") return mode === settings.mode ? null : "repliesLinkRequired";
  return availability === "disconnected" && mode === settings.mode ? "repliesDisconnected" : "repliesNotConnected";
}

function MessageCountCard({ state, onRetry }: Readonly<{ state: MessageCountState; onRetry: () => void }>) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  if (state.status === "read" && !state.count) return null;
  const format = (value: number) => new Intl.NumberFormat(i18n.language.startsWith("pt") ? "pt-BR" : "es-PE").format(value);
  const count = state.status === "read" ? state.count : null;
  return <View style={[styles.section, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <ThemedText type="subtitle">{t("repliesCountTitle")}</ThemedText>
    {count ? <View style={styles.heading}>
      <ThemedText>{count.sent < count.free ? t("repliesCountUsed", { sent: format(count.sent), free: format(count.free) })
        : t("repliesCountOver", { sent: format(count.sent) })}</ThemedText>
      {/* Stopped with free ones counted as left (some failed afterwards): «te quedan» would contradict the notice. */}
      {count.stopped && count.sent < count.free ? null : <ThemedText type="small" themeColor="textSecondary">{count.sent < count.free
        ? t("repliesCountLeft", { left: format(count.free - count.sent) }) : t("repliesCountFreeUsed", { free: format(count.free) })}</ThemedText>}
      {count.stopped ? <ThemedText type="small" style={{ color: theme.error }}>{t("repliesCountStopped")}</ThemedText> : null}
    </View> : state.status === "failed" ? <>
      <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("repliesLoadError")}</ThemedText>
      <Button variant="secondary" onPress={onRetry}>{t("repliesRetry")}</Button>
    </> : <ActivityIndicator accessibilityLabel={t("repliesLoading")} color={theme.primary} />}
  </View>;
}

export default function ReplySettingsScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const toast = useToast();
  // Null until the seller types: the field then shows what is stored.
  const [typed, setTyped] = useState<PauseInput | null>(null);
  const [typedKeyword, setTypedKeyword] = useState<string | null>(null);
  const [outOfRange, setOutOfRange] = useState(false);
  const [keywordError, setKeywordError] = useState<KeywordError["code"] | null>(null);
  const count = useMessageCount();
  const { settings, loadFailed, phase, failed, featureOff, sending, load, change } = useReplySettings((saved) => {
    // Another option hides the field, so what was typed there goes with it.
    if (saved.kind !== "keyword") { setTyped(null); setOutOfRange(false); }
    if (saved.kind !== "pause") { setTypedKeyword(null); setKeywordError(null); }
    toast({ message: t("repliesSaved"), tone: "success" });
  });
  const loadCount = count.load;
  useFocusEffect(useCallback(() => { void load(); void loadCount(); }, [load, loadCount]));

  const stored = settings ? pauseInputOf(settings.pauseMinutes) : null;
  const pause = typed ?? stored;
  const pauseDirty = typed !== null && stored !== null && (typed.value !== stored.value || typed.unit !== stored.unit);
  const storedKeyword = settings?.keyword ?? t("repliesDefaultKeyword");
  const keyword = typedKeyword ?? storedKeyword;
  const keywordDirty = keyword !== storedKeyword;
  const dirty = settings?.mode === "attends" ? pauseDirty : settings?.mode === "takes_order" && keywordDirty;
  usePreventRemove(dirty, ({ data }) => showConfirmation({ title: t("repliesLeaveTitle"), confirmLabel: t("repliesLeaveConfirm"),
    cancelLabel: t("repliesLeaveStay"), destructive: true, onConfirm: () => navigation.dispatch(data.action) }));

  if (!settings || !pause) return loadFailed
    ? <ScreenState status="error" title={t("repliesLoadError")} action={<Button onPress={() => void load()}>{t("repliesRetry")}</Button>} />
    : <ScreenState status="loading" title={t("repliesLoading")} />;

  const busy = phase !== "idle";
  const edit = (next: PauseInput) => { setTyped(next); setOutOfRange(false); };
  const save = () => {
    const minutes = pauseMinutesOf(pause);
    if (minutes === null) { setOutOfRange(true); return; }
    change({ kind: "pause", minutes });
  };
  const saveKeyword = () => {
    const parsed = parseKeyword(keyword);
    if (!parsed.success) { setKeywordError(parsed.error.code); return; }
    setTypedKeyword(parsed.data);
    change({ kind: "keyword", keyword: parsed.data });
  };
  const choose = (value: string) => {
    const mode = value as ReplyMode;
    // The one in force changes nothing, also when its number is gone.
    if (mode === settings.mode) return;
    change(mode === "takes_order" ? { kind: "mode", mode, keyword: storedKeyword } : { kind: "mode", mode });
  };
  // Without the feature «Atiende solo» is not an option.
  const options = modes.filter(({ value }) => value === "off" || settings.modes[value] !== undefined).map(({ value, label }) => {
    const reason = reasonOf(value, settings);
    return { value, label: t(label), ...(reason ? { description: t(reason) } : {}),
      disabled: value !== "off" && value !== settings.mode && settings.modes[value] !== "available" };
  });
  const card = [styles.section, { backgroundColor: theme.backgroundElement, borderColor: theme.border }];

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={Platform.OS === "ios" ? ["top", "left", "right", "bottom"] : ["top", "left", "right"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <ThemedText type="title" accessibilityRole="header">{t("repliesTitle")}</ThemedText>
        <View style={card}>
          <ChipGroup accessibilityLabel={t("repliesTitle")} disabled={busy} options={options}
            value={sending?.kind === "mode" ? sending.mode : settings.mode} onValueChange={choose} />
          {reasonOf("attends", settings) === "repliesLinkRequired"
            ? <Button variant="secondary" onPress={() => router.push("/settings/appearance?focus=catalog")}>{t("repliesGoToAppearance")}</Button> : null}
        </View>
        {settings.mode === "takes_order" ? <View style={card}>
          <Field invalid={keywordError !== null} disabled={busy}>
            <FieldLabel>{t("repliesKeyword")}</FieldLabel>
            <Input accessibilityLabel={t("repliesKeyword")} autoCapitalize="none" autoCorrect={false} value={keyword}
              onChangeText={(value) => { setTypedKeyword(value); setKeywordError(null); }} />
            {keywordError ? <FieldError>{t(keywordError === "empty" ? "repliesKeywordEmpty" : "repliesKeywordFormat")}</FieldError> : null}
          </Field>
          <Button disabled={busy || !keywordDirty} loading={sending?.kind === "keyword" && phase === "saving"} onPress={saveKeyword}>{t("repliesSave")}</Button>
        </View> : null}
        {settings.mode === "attends" ? <View style={card}>
          <Field invalid={outOfRange} disabled={busy}>
            <FieldLabel>{t("repliesPause")}</FieldLabel>
            <Input accessibilityLabel={t("repliesPause")} keyboardType="number-pad" value={pause.value} onChangeText={(value) => edit({ ...pause, value })} />
            {outOfRange ? <FieldError>{t("repliesOutOfRange")}</FieldError> : null}
          </Field>
          <Field disabled={busy}>
            <FieldLabel>{t("repliesUnit")}</FieldLabel>
            <OptionSelector allowEmpty={false} fullWidth value={pause.unit} onValueChange={(unit) => edit({ ...pause, unit: unit as PauseUnit })}
              options={[{ value: "minutes", label: t("repliesMinutes") }, { value: "hours", label: t("repliesHours") }]} />
          </Field>
          <Button disabled={busy || !pauseDirty} loading={sending?.kind === "pause" && phase === "saving"} onPress={save}>{t("repliesSave")}</Button>
        </View> : null}
        <MessageCountCard state={count.state} onRetry={() => void count.load()} />
        {phase === "in_doubt" ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("repliesInDoubt")}</ThemedText> : null}
        {featureOff ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("repliesFeatureOff")}</ThemedText> : null}
        {failed ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("repliesSaveFailed")}</ThemedText> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { padding: 16, gap: 24, paddingBottom: 24, width: "100%", maxWidth: 640, alignSelf: "center" },
  heading: { gap: 8 }, section: { gap: 16, padding: 16, borderWidth: 1, borderRadius: 8 } });
