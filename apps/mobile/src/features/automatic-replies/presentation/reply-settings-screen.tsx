import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Switch, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import type { ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import { pauseInputOf, pauseMinutesOf, type PauseInput, type PauseUnit } from "@shared/reply-pause";
import { useReplySettings } from "@mobile/features/automatic-replies/presentation/use-reply-settings";
import { useFeature } from "@mobile/features/users/ui-composition";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useToast } from "@mobile/components/ui/toast";
import { useTheme } from "@mobile/hooks/use-theme";

const switchText = ({ on, availability }: ReplySettingsResponse) =>
  availability === "not_connected" ? (on ? "repliesOnNotConnected" : "repliesNotConnected")
    : on ? "repliesOn" : availability === "store_link_required" ? "repliesLinkRequired" : "repliesOff";

function ReplySettingsForm() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const toast = useToast();
  // Null until the seller types: the field then shows what is stored.
  const [typed, setTyped] = useState<PauseInput | null>(null);
  const [outOfRange, setOutOfRange] = useState(false);
  const { settings, loadFailed, phase, failed, sending, load, change } = useReplySettings((saved) => {
    if (saved.kind === "pause") setTyped(null);
    toast({ message: t("repliesSaved"), tone: "success" });
  });
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const stored = settings ? pauseInputOf(settings.pauseMinutes) : null;
  const pause = typed ?? stored;
  const dirty = typed !== null && stored !== null && (typed.value !== stored.value || typed.unit !== stored.unit);
  usePreventRemove(dirty, ({ data }) => showConfirmation({ title: t("repliesLeaveTitle"), confirmLabel: t("repliesLeaveConfirm"),
    cancelLabel: t("repliesLeaveStay"), destructive: true, onConfirm: () => navigation.dispatch(data.action) }));

  if (!settings || !pause) return loadFailed
    ? <ScreenState status="error" title={t("repliesLoadError")} action={<Button onPress={() => void load()}>{t("repliesRetry")}</Button>} />
    : <ScreenState status="loading" title={t("repliesLoading")} />;

  const busy = phase !== "idle";
  // A switch that is on can always be turned off.
  const switchLocked = busy || (!settings.on && settings.availability !== "available");
  const edit = (next: PauseInput) => { setTyped(next); setOutOfRange(false); };
  const save = () => {
    const minutes = pauseMinutesOf(pause);
    if (minutes === null) { setOutOfRange(true); return; }
    change({ kind: "pause", minutes });
  };
  const card = [styles.section, { backgroundColor: theme.backgroundElement, borderColor: theme.border }];

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={Platform.OS === "ios" ? ["top", "left", "right", "bottom"] : ["top", "left", "right"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        <ThemedText type="title" accessibilityRole="header">{t("repliesTitle")}</ThemedText>
        <View style={card}>
          <View style={styles.toggle}>
            <View style={[styles.label, styles.heading]}><ThemedText type="subtitle">{t("repliesTitle")}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">{t(switchText(settings))}</ThemedText></View>
            <Switch accessibilityLabel={t("repliesTitle")} accessibilityHint={t(switchText(settings))} disabled={switchLocked} hitSlop={10}
              trackColor={{ true: theme.primary }} value={sending?.kind === "switch" ? sending.on : settings.on}
              onValueChange={(on) => change({ kind: "switch", on })} />
          </View>
          {!settings.on && settings.availability === "store_link_required"
            ? <Button variant="secondary" onPress={() => router.push("/settings/appearance?focus=catalog")}>{t("repliesGoToAppearance")}</Button> : null}
        </View>
        <View style={card}>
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
          <Button disabled={busy || !dirty} loading={sending?.kind === "pause" && phase === "saving"} onPress={save}>{t("repliesSave")}</Button>
        </View>
        {phase === "in_doubt" ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("repliesInDoubt")}</ThemedText> : null}
        {failed ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("repliesSaveFailed")}</ThemedText> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView></ThemedView>;
}

/** Also what stays on screen when the feature is taken away while it is open. */
export default function ReplySettingsScreen() {
  const { t } = useTranslation();
  const on = useFeature("automatic_replies");
  return on ? <ReplySettingsForm /> : <ScreenState status="empty" title={t("repliesFeatureOff")} />;
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { padding: 16, gap: 24, paddingBottom: 24, width: "100%", maxWidth: 640, alignSelf: "center" },
  heading: { gap: 8 }, section: { gap: 16, padding: 16, borderWidth: 1, borderRadius: 8 }, toggle: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 }, label: { flex: 1 } });
