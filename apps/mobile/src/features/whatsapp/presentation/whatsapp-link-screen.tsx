import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import { informationalErrorCodes } from "@mobile/features/whatsapp/application/reception-lifecycle";
import { CatalogReadinessHint } from "@mobile/features/whatsapp/presentation/catalog-readiness-hint";
import { NoticesOffBanner, useNotices } from "@mobile/features/notifications/composition";
import { QrCode } from "@mobile/features/whatsapp/presentation/qr-code";
import { whatsAppScreenState } from "@mobile/features/whatsapp/domain/screen-state";
import { useWhatsApp } from "@mobile/features/whatsapp/presentation/whatsapp-provider";
import { useTheme } from "@mobile/hooks/use-theme";

const rejectionTexts = {
  connected_here: "whatsappNumberConnectedHere",
  connected_elsewhere: "whatsappNumberConnectedElsewhere",
  not_checked: "whatsappNumberNotChecked",
} as const;

type Feedback = "linkError" | "unlinkError" | "remoteLogoutUnconfirmed" | null;

function useSecondsLeft(expiresAt: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return expiresAt === null ? null : Math.max(0, Math.ceil((expiresAt - now) / 1000));
}

export default function WhatsAppLinkScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const theme = useTheme();
  const { runtime, status, refresh, connection, reloadConnection } = useWhatsApp();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const secondsLeft = useSecondsLeft(status.qr?.expiresAt ?? null);
  const promptOnConnected = useNotices()?.promptOnConnected;
  const connected = status.link === "linked" && status.connection === "connected";
  const expiredSession = status.link === "linked" && status.connection === "sessionExpired";
  const view = whatsAppScreenState({ link: status.link, expired: expiredSession, linkNumber: status.linkNumber, connection });
  // A business that receives through the official connection may never link this phone, and is asked all the same.
  const asksNotices = connected || (view.kind === "official" && view.status === "connected");
  // Only a real connection asks for notices; an expired QR never reaches `connected`.
  useEffect(() => { if (asksNotices) void promptOnConnected?.(); }, [asksNotices, promptOnConnected]);
  useFocusEffect(useCallback(() => { void reloadConnection(); }, [reloadConnection]));

  const run = async (operation: () => Promise<Feedback>) => {
    if (!runtime || busy) return;
    setBusy(true);
    setFeedback(await operation());
    await refresh();
    setBusy(false);
  };
  const link = () => run(async () => (await runtime?.linkAccount())?.success ? null : "linkError");
  const unlink = () => run(async () => {
    const result = await runtime?.unlinkAccount();
    if (!result?.success) return "unlinkError";
    return result.data.remoteLogoutConfirmed ? null : "remoteLogoutUnconfirmed";
  });
  const relink = () => run(async () => {
    const result = await runtime?.unlinkAccount();
    if (!result?.success) return "unlinkError";
    return (await runtime?.linkAccount())?.success ? null : "linkError";
  });
  const newQr = () => run(async () => (await runtime?.reception.connect())?.success ? null : "linkError");
  const reconnect = newQr;
  const linkAnyway = expiredSession ? relink : link;
  const chats = <Button onPress={() => router.push("/whatsapp/chats")}>{t("whatsappOpenChats")}</Button>;
  const unsynced = status.unsynced > 0 ? <ThemedText type="small" themeColor="textSecondary">{t("whatsappUnsynced", { count: status.unsynced })}</ThemedText> : null;
  /** Without this phone's own screen, the chats it keeps and what is left to upload stay at hand. */
  const kept = view.kind === "official" || view.kind === "loading" || view.kind === "load_error";
  const showsLink = view.kind === "link" || view.kind === "link_with_hint";

  const expired = secondsLeft === 0;
  const connectionLabel = status.connection === "connected" ? "whatsappConnected"
    : status.connection === "connecting" ? "whatsappConnecting"
    : status.connection === "reconnecting" ? "whatsappReconnecting" : "whatsappDisconnected";

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.root}>
        <ScrollView contentContainerStyle={styles.content}>
          <ThemedText type="title" accessibilityRole="header">{t("whatsappTitle")}</ThemedText>

          {view.kind === "loading" ? <ScreenState status="loading" title={t("whatsappTitle")} /> : null}
          {view.kind === "load_error" ? <ScreenState status="error" title={t("whatsappConnectionUnread")} onRetry={() => void reloadConnection()} /> : null}

          {view.kind === "official" ? (
            <>
              <ThemedText type="subtitle">{t(view.status === "connected" ? "whatsappOfficialTitle" : "whatsappDisconnected")}</ThemedText>
              <ThemedText themeColor="textSecondary">{t(view.status === "connected" ? "whatsappOfficialReceives" : "whatsappOfficialCut", { number: formatPhone(view.phoneNumber) })}</ThemedText>
              <Button variant="secondary" loading={busy} disabled={!runtime} onPress={() => void linkAnyway()}>
                {t(view.status === "connected" ? "whatsappLinkOtherNumber" : "whatsappLinkByQr")}
              </Button>
            </>
          ) : null}

          {kept && status.hasChats ? chats : null}
          {kept ? unsynced : null}

          {showsLink && status.link === "none" ? (
            <>
              <ThemedText themeColor="textSecondary">{t("whatsappDescription")}</ThemedText>
              <Button loading={busy} disabled={!runtime} onPress={() => void link()}>{t("whatsappLink")}</Button>
            </>
          ) : null}

          {showsLink && status.link === "otherCompany" ? (
            <>
              <ThemedText accessibilityRole="alert">{t("whatsappOtherCompany")}</ThemedText>
              <Button variant="destructive" loading={busy} onPress={() => void unlink()}>{t("whatsappUnlink")}</Button>
            </>
          ) : null}

          {showsLink && status.link === "linked" ? (
            <>
              <ThemedText type="subtitle">{t(connectionLabel)}</ThemedText>
              {status.connection === "sessionExpired" ? (
                <>
                  <ThemedText accessibilityRole="alert">{t("whatsappSessionExpired")}</ThemedText>
                  <Button loading={busy} onPress={() => void relink()}>{t("whatsappRelink")}</Button>
                  {view.kind === "link_with_hint" ? (
                    <ThemedText>{t(view.status === "connected" ? "whatsappOfficialHint" : "whatsappOfficialCutHint", { number: formatPhone(view.phoneNumber) })}</ThemedText>
                  ) : null}
                </>
              ) : null}
              {status.qr ? (
                <View style={styles.qr}>
                  <ThemedText themeColor="textSecondary">{t("whatsappAwaitingQr")}</ThemedText>
                  {expired ? (
                    <>
                      <ThemedText accessibilityRole="alert">{t("whatsappQrExpired")}</ThemedText>
                      <Button loading={busy} onPress={() => void newQr()}>{t("whatsappNewQr")}</Button>
                    </>
                  ) : (
                    <>
                      <QrCode value={status.qr.value} accessibilityLabel={t("whatsappAwaitingQr")} />
                      <ThemedText type="small" themeColor="textSecondary">{t("whatsappQrExpiresIn", { seconds: secondsLeft ?? 0 })}</ThemedText>
                    </>
                  )}
                </View>
              ) : null}
              {status.connection === "disconnected" && status.lastError ? (
                <>
                  {/* A storage failure has its own text below. */}
                  {status.lastError.code === "LOCAL_STORAGE_FAILED" ? null : <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("whatsappConnectionError", { code: status.lastError.code })}</ThemedText>}
                  <Button loading={busy} onPress={() => void reconnect()}>{t("whatsappReconnect")}</Button>
                </>
              ) : null}
              {unsynced}
              {chats}
              <Button variant="secondary" loading={busy} onPress={() => void unlink()}>{t("whatsappUnlink")}</Button>
            </>
          ) : null}

          <NoticesOffBanner />
          <CatalogReadinessHint />

          {status.notice && informationalErrorCodes.includes(status.notice) ? (
            <View style={[styles.notice, { backgroundColor: theme.backgroundElement }]}>
              <ThemedText type="small">{t(`whatsappNotice${status.notice}`)}</ThemedText>
            </View>
          ) : null}
          {status.lastError?.code === "LOCAL_STORAGE_FAILED" ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("whatsappLocalStorageFailed")}</ThemedText> : null}
          {status.numberNotice ? <ThemedText accessibilityRole="alert">{t(rejectionTexts[status.numberNotice])}</ThemedText> : null}
          {feedback === "linkError" ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("whatsappLinkError")}</ThemedText> : null}
          {feedback === "unlinkError" ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("whatsappUnlinkError")}</ThemedText> : null}
          {feedback === "remoteLogoutUnconfirmed" ? <ThemedText accessibilityRole="alert">{t("whatsappRemoteLogoutUnconfirmed")}</ThemedText> : null}
        </ScrollView>
      </SafeAreaView>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { padding: 16, gap: 16 },
  qr: { alignItems: "center", gap: 12 },
  notice: { padding: 12, borderRadius: 8 },
});
