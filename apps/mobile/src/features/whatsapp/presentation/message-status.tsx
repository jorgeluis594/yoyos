import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import type { SendFailure, SendState } from "@mobile/features/whatsapp/domain/outgoing-message";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

const icons = {
  sending: { ios: "clock", android: "schedule" },
  sent: { ios: "checkmark", android: "check" },
  failed: { ios: "exclamationmark.circle", android: "error" },
} as const;

/** Beside the time of an outgoing message: clock, check or error. What a screen reader says for it goes with the time. */
export function SendIcon({ send }: Readonly<{ send: SendState }>) {
  const theme = useTheme();
  return (
    <View testID={`send-${send.kind}`}>
      <ScaledSymbol name={icons[send.kind]} size={tokens.sizing.iconInline} tintColor={send.kind === "failed" ? theme.error : theme.textSecondary} />
    </View>
  );
}

const reasons = {
  not_connected: "whatsappNotSentOffline",
  refused: "whatsappNotSentRefused",
  in_doubt: "whatsappInDoubt",
} as const satisfies Record<SendFailure, string>;

/** Characters of the message a screen reader hears on its **Reintentar**. */
const retryLabelLength = 40;

/** Under a failed message: why it failed, **Reintentar** and, after a tap that could not start, what stopped it. */
export function SendFailureNotice({ failure, text, blockedReason, notice, onRetry }: Readonly<{
  failure: SendFailure;
  text: string;
  /** The connection notice that blocks sending, or undefined when it can be retried. */
  blockedReason: string | undefined;
  notice: string | undefined;
  onRetry: () => void;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const start = text.length > retryLabelLength ? `${text.slice(0, retryLabelLength)}…` : text;
  return (
    <View style={styles.failure}>
      <ThemedText type="small" accessibilityRole="alert" style={[styles.reason, { color: theme.error }]}>{t(reasons[failure])}</ThemedText>
      <Button variant="ghost" disabled={blockedReason !== undefined} accessibilityHint={blockedReason}
        accessibilityLabel={t("whatsappRetryMessage", { text: start })} onPress={onRetry}>{t("whatsappRetry")}</Button>
      {notice !== undefined ? <ThemedText type="small" accessibilityRole="alert" style={styles.reason}>{notice}</ThemedText> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  failure: { alignSelf: "flex-end", alignItems: "flex-end", maxWidth: "80%", marginHorizontal: tokens.spacing["4"], marginTop: tokens.spacing["1"] },
  reason: { textAlign: "right" },
});
