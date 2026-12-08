import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { walletProviderLabel } from "@shared/wallet-providers";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Collapsible } from "@mobile/components/ui/collapsible";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useTheme } from "@mobile/hooks/use-theme";
import type { ReaderController } from "../application/reader-controller";
import type { ReaderStatus } from "../domain/reader-status";
import { agoText } from "./reader-labels";
import { useReaderState, type ReaderGuide } from "./use-reader-state";

type Props = Readonly<{ controller: ReaderController | null; onClose: () => void }>;
type Active = Extract<ReaderStatus, { kind: "active" }>;

function Block({ children }: Readonly<{ children: ReactNode }>) {
  return <View style={styles.block}>{children}</View>;
}

function Disclosure() {
  const { t } = useTranslation();
  return <>
    <Block><ThemedText>{t("paymentReaderDisclosure")}</ThemedText></Block>
    <Block><ThemedText themeColor="textSecondary">{t("paymentReaderNonAffiliation")}</ThemedText></Block>
  </>;
}

function Notice({ children, warning = false }: Readonly<{ children: ReactNode; warning?: boolean }>) {
  const theme = useTheme();
  return <View style={[styles.notice, { backgroundColor: warning ? theme.warningSurface : theme.backgroundElement }]}>{children}</View>;
}

function ActiveBody({ status, now, controller, onRetry }: Readonly<{ status: Active; now: Date; controller: ReaderController; onRetry: () => void }>) {
  const { t } = useTranslation();
  const { lastReceived, unsent } = status;
  return <>
    {unsent ? <Notice warning>
      <ThemedText>{t(unsent.cause === "offline" ? "paymentReaderUnsentOffline" : "paymentReaderUnsentRefused", { count: unsent.count })}</ThemedText>
      {unsent.cause === "refused" ? <Button variant="secondary" onPress={onRetry}>{t("retry")}</Button> : null}
    </Notice> : <Notice>
      <ThemedText type="smallBold" accessibilityRole="header">{t("paymentReaderActive")}</ThemedText>
      {lastReceived
        ? <ThemedText>{t("paymentReaderLastReceived", { ago: agoText(t, lastReceived.at, now), provider: walletProviderLabel(lastReceived.provider) })}</ThemedText>
        : <>
          <ThemedText>{t("paymentReaderNoPaymentsYet")}</ThemedText>
          <ThemedText themeColor="textSecondary">{t("paymentReaderTestHint")}</ThemedText>
        </>}
    </Notice>}
    {status.batteryRestricted ? <Notice warning>
      <ThemedText>{t("paymentReaderBattery")}</ThemedText>
      {controller.isXiaomi() ? <ThemedText>{t("paymentReaderBatteryXiaomi")}</ThemedText> : null}
      <Button variant="secondary" onPress={() => void controller.openBatterySettings()}>{t("paymentReaderAllowBackground")}</Button>
    </Notice> : null}
    <Collapsible title={t("paymentReaderWhatItReads")}><Disclosure /></Collapsible>
  </>;
}

export function PaymentReaderScreen({ controller, onClose }: Props) {
  const { t } = useTranslation();
  const { status, now, guide, deactivationFailed, activate, deactivate, retryUnsent } = useReaderState(controller);
  if (controller === null) return null;

  const confirmDeactivate = () => showConfirmation({
    title: t("paymentReaderDeactivateTitle"),
    description: t("paymentReaderDeactivateMessage"),
    confirmLabel: t("paymentReaderDeactivate"),
    cancelLabel: t("paymentReaderKeepActive"),
    onConfirm: () => void deactivate(),
  });

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <ScrollView contentContainerStyle={styles.content}>
      <ThemedText type="title" accessibilityRole="header">{t("paymentReaderTitle")}</ThemedText>
      {status === null ? null : status.kind === "checking" ? <ScreenState status="loading" title={t("paymentReaderChecking")} />
        : status.kind === "active" ? <>
          <ActiveBody status={status} now={now} controller={controller} onRetry={() => void retryUnsent()} />
          {deactivationFailed ? <Notice warning><ThemedText>{t("paymentReaderDeactivationFailed")}</ThemedText></Notice> : null}
          <Button variant="secondary" onPress={confirmDeactivate}>{t("paymentReaderDeactivate")}</Button>
        </>
        : status.kind === "stopped" ? <>
          <Notice warning><ThemedText>{t("paymentReaderStopped")}</ThemedText></Notice>
          <GuideText guide={guide} />
          <Button onPress={() => void activate()}>{t("paymentReaderActivate")}</Button>
        </>
        : <>
          {status.reason === "activation_failed" ? <Notice warning><ThemedText>{t("paymentReaderActivationFailed")}</ThemedText></Notice> : null}
          <Block><ThemedText>{t("paymentReaderExplanation")}</ThemedText></Block>
          <Disclosure />
          <GuideText guide={guide} />
          <Button onPress={() => void activate()}>{t("paymentReaderActivate")}</Button>
          <Button variant="secondary" onPress={onClose}>{t("paymentReaderNotNow")}</Button>
          {status.reason === "turned_off" ? <>
            <Block><ThemedText themeColor="textSecondary">{t("paymentReaderTurnedOffHint")}</ThemedText></Block>
            <Button variant="ghost" onPress={() => void controller.openAccessSettings()}>{t("paymentReaderOpenAccess")}</Button>
          </> : null}
        </>}
    </ScrollView>
  </SafeAreaView></ThemedView>;
}

function GuideText({ guide }: Readonly<{ guide: ReaderGuide | null }>) {
  const { t } = useTranslation();
  if (guide === null) return null;
  return <Notice><ThemedText>{t(guide === "access" ? "paymentReaderGuideAccess" : "paymentReaderGuideApp")}</ThemedText></Notice>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: 16, gap: 16, width: "100%", maxWidth: 640, alignSelf: "center" },
  block: { gap: 8 },
  notice: { borderRadius: 8, padding: 16, gap: 12 },
});
