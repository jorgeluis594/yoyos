import { useCallback, useState } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import type { OrderClosingSettings } from "@shared/contracts/order-closing";
import { useOrderClosing } from "@mobile/features/order-closing/presentation/use-order-closing";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldDescription, FieldLabel } from "@mobile/components/ui/field";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useToast } from "@mobile/components/ui/toast";
import { useTheme } from "@mobile/hooks/use-theme";

type Closing = OrderClosingSettings["closing"];

const options = [
  { value: "confirmation_or_payment", label: "closingOnPayment", help: "closingOnPaymentHelp" },
  { value: "dispatch", label: "closingOnDispatch", help: "closingOnDispatchHelp" },
] as const;

export default function OrderClosingScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const navigation = useNavigation();
  const toast = useToast();
  // Null until the person chooses: the selector then shows what is stored.
  const [picked, setPicked] = useState<Closing | null>(null);
  const { stored, loadFailed, phase, failed, load, change } = useOrderClosing(() => {
    setPicked(null);
    toast({ message: t("closingSaved"), tone: "success" });
  });
  useFocusEffect(useCallback(() => { void load(); }, [load]));

  const chosen = picked ?? stored;
  const dirty = chosen !== null && stored !== null && chosen !== stored;
  usePreventRemove(dirty, ({ data }) => showConfirmation({ title: t("closingLeaveTitle"), confirmLabel: t("closingLeaveConfirm"),
    cancelLabel: t("closingLeaveStay"), destructive: true, onConfirm: () => navigation.dispatch(data.action) }));

  if (!chosen) return loadFailed
    ? <ScreenState status="error" title={t("closingLoadError")} action={<Button onPress={() => void load()}>{t("closingRetry")}</Button>} />
    : <ScreenState status="loading" title={t("closingLoading")} />;

  const busy = phase !== "idle";

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={Platform.OS === "ios" ? ["top", "left", "right", "bottom"] : ["top", "left", "right"]}>
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <ThemedText type="title" accessibilityRole="header">{t("closingTitle")}</ThemedText>
      <ThemedText themeColor="textSecondary">{t("closingDescription")}</ThemedText>
      <View style={[styles.section, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <Field disabled={busy}>
          <FieldLabel>{t("closingQuestion")}</FieldLabel>
          <OptionSelector testID="order-closing-options" allowEmpty={false} fullWidth value={chosen} onValueChange={(value) => setPicked(value as Closing)}
            options={options.map((option) => ({ value: option.value, label: t(option.label) }))} />
          {chosen === "dispatch" ? <FieldDescription>{t("closingDispatchNote")}</FieldDescription> : null}
        </Field>
        {/* Each option with its text, before choosing; the chosen one is named above. */}
        {options.map((option) => <View key={option.value} accessible style={styles.option}>
          <ThemedText type="smallBold">{t(option.label)}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">{t(option.help)}</ThemedText>
        </View>)}
        {phase === "in_doubt" ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("closingInDoubt")}</ThemedText> : null}
        {failed ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("closingSaveFailed")}</ThemedText> : null}
        <Button disabled={busy || !dirty} loading={phase === "saving"} onPress={() => change(chosen)}>{t("closingSave")}</Button>
      </View>
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({ page: { flex: 1 }, content: { padding: 16, gap: 16, paddingBottom: 24, width: "100%", maxWidth: 640, alignSelf: "center" },
  section: { gap: 16, padding: 16, borderWidth: 1, borderRadius: 8 }, option: { gap: 4 } });
