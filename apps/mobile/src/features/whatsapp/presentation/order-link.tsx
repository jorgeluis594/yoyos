import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useCan } from "@mobile/features/users/ui-composition";
import type { LinkNotice } from "@mobile/features/whatsapp/presentation/use-order-link";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The row of the order strip that sends its link: the button, busy while it works, and «Link enviado» for a moment. */
export function SendLinkRow({ number, phase, blockedReason, onPress }: Readonly<{
  number: number;
  phase: "idle" | "working" | "sent";
  /** The connection notice that blocks sending, or undefined when it can be sent. */
  blockedReason: string | undefined;
  onPress: () => void;
}>) {
  const { t } = useTranslation();
  return (
    <View style={styles.row}>
      {phase === "sent" ? <ThemedText type="small" accessibilityLiveRegion="polite" style={styles.sent}>{t("whatsappLinkSent")}</ThemedText>
        : <Button variant="secondary" loading={phase === "working"} disabled={blockedReason !== undefined} accessibilityHint={blockedReason}
          accessibilityLabel={t("whatsappSendLinkSpoken", { number })} onPress={onPress}>{t("whatsappSendLink")}</Button>}
    </View>
  );
}

/** Why **Enviar link** is missing when it cannot be told whether something is still to be resolved. */
export function UnreadPendingsRow({ onRetry }: Readonly<{ onRetry: () => void }>) {
  const { t } = useTranslation();
  return (
    <View style={styles.row}>
      <ThemedText type="small" accessibilityRole="alert">{t("pending.failedRead")}</ThemedText>
      <Button variant="secondary" onPress={onRetry}>{t("retry")}</Button>
    </View>
  );
}

/** The way to the store's link, for who may change it; anyone else is told who can. */
function ChooseStoreLink() {
  const { t } = useTranslation();
  const router = useRouter();
  return useCan("settings.manage")
    ? <Button variant="secondary" onPress={() => router.push("/settings/appearance?focus=catalog")}>{t("catalogGoToAppearance")}</Button>
    : <ThemedText type="small">{t("askAdministrator")}</ThemedText>;
}

/** What stopped a link from being sent, and what a confirmed review left to say. */
export function LinkNotices({ notice, reviewNote }: Readonly<{ notice: LinkNotice | undefined; reviewNote: string | undefined }>) {
  const theme = useTheme();
  if (!notice && reviewNote === undefined) return null;
  return (
    <View style={styles.notices}>
      {reviewNote !== undefined ? <ThemedText type="small" accessibilityLiveRegion="polite">{reviewNote}</ThemedText> : null}
      {notice ? <ThemedText type="small" accessibilityRole={notice.tone === "alert" ? "alert" : undefined} accessibilityLiveRegion="polite"
        style={notice.tone === "alert" ? { color: theme.error } : undefined}>{notice.text}</ThemedText> : null}
      {notice?.storeLink ? <ChooseStoreLink /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: tokens.spacing["4"], paddingBottom: tokens.spacing["2"] },
  sent: { minHeight: tokens.sizing.touchTargetMinSize, textAlign: "center", textAlignVertical: "center" },
  notices: { gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
});
