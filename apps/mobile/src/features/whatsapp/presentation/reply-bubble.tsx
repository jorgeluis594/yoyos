import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import type { ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

const reasonKeys = {
  window_closed: "whatsappReplyWindowClosed", unknown_time: "whatsappReplyUnknownTime", out_of_stock: "whatsappReplyOutOfStock",
  refused: "whatsappReplyRefused", disconnected: "whatsappReplyDisconnected", other: "whatsappReplyNotSent",
} as const;

/** A reply of Yoyos: an outgoing bubble told apart by its label, with its state and no **Reintentar**. */
export function ReplyBubble({ reply, time }: Readonly<{ reply: ChatReply; time: string }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const state = reply.state === "sending" ? t("whatsappSending") : reply.state === "sent" ? t("whatsappOutgoing")
    : reply.state === "in_doubt" ? t("whatsappReplyInDoubt") : t(reasonKeys[reply.reason ?? "other"]);
  const failed = reply.state === "not_sent" || reply.state === "in_doubt";
  return (
    <View testID="reply-bubble" accessible accessibilityLabel={`${t("whatsappReplySpoken", { text: reply.text })}. ${state}, ${time}`}
      style={[styles.bubble, { backgroundColor: theme.backgroundSelected, borderColor: theme.primary }]}>
      <View style={styles.label}>
        <ScaledSymbol name={{ ios: "sparkles", android: "auto_awesome" }} size={tokens.sizing.iconInline} tintColor={theme.primary} />
        <ThemedText type="smallBold">{t("whatsappReplyLabel")}</ThemedText>
      </View>
      <ThemedText>{reply.text}</ThemedText>
      <ThemedText themeColor="textSecondary" style={[styles.meta, failed && { color: theme.error }]}>{`${time} · ${state}`}</ThemedText>
    </View>
  );
}

const { caption } = tokens.typography.roles;
const styles = StyleSheet.create({
  bubble: { alignSelf: "flex-end", maxWidth: "80%", marginHorizontal: tokens.spacing["4"], marginTop: tokens.spacing["1"], paddingHorizontal: tokens.spacing["3"],
    paddingVertical: tokens.spacing["2"], borderRadius: tokens.radius.overlay, borderWidth: tokens.sizing.borderWidth, gap: tokens.spacing["1"] },
  label: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  meta: { alignSelf: "flex-end", textAlign: "right", fontSize: caption.size, lineHeight: caption.lineHeight, fontVariant: ["tabular-nums"] },
});
