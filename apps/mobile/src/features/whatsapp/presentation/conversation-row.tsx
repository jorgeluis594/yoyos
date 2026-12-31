/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { contactLabelOf } from "@mobile/features/whatsapp/domain/contact-label";
import type { ChatReply } from "@mobile/features/whatsapp/domain/chat-replies";
import type { ConversationSummary } from "@mobile/features/whatsapp/domain/stored-message";
import { listTimeLabel } from "@mobile/features/whatsapp/presentation/chat-dates";
import { abbreviateLid, messagePreview, rowLabel, spokenLabel } from "@mobile/features/whatsapp/presentation/chat-labels";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** One conversation: contact, time, preview and «Sin sincronizar». A screen reader reads the row as one element. */
export function ConversationRow({ conversation, reply, now, onPress }: Readonly<{ conversation: ConversationSummary; reply?: ChatReply | undefined; now: Date; onPress: () => void }>) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const label = contactLabelOf({ customerName: conversation.customerName, contact: conversation.contact, identifier: abbreviateLid(conversation.chatId) });
  const { title, secondary } = rowLabel(label);
  const preview = messagePreview(conversation.lastMessage, t, reply);
  const sentAt = preview.replyAt ?? conversation.lastMessage.sentAt;
  const when = sentAt === null ? t("whatsappUnknownDate")
    : listTimeLabel(sentAt, now, i18n.language, { today: t("whatsappToday"), yesterday: t("whatsappYesterday") });
  const unsynced = conversation.unsynced > 0;
  const spoken = [spokenLabel(label), when, preview.spoken, unsynced ? t("whatsappUnsyncedSpoken") : null].filter((part) => part !== null).join(", ");
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={spoken} onPress={onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: theme.border, backgroundColor: pressed ? theme.backgroundSelected : "transparent" }]}>
      <View style={styles.line}>
        <View style={styles.contact}>
          <ThemedText numberOfLines={1} style={styles.name}>{title}</ThemedText>
          {secondary !== null ? <ThemedText numberOfLines={1} themeColor="textSecondary" style={styles.secondary}>{secondary}</ThemedText> : null}
        </View>
        <ThemedText themeColor="textSecondary" style={styles.caption}>{when}</ThemedText>
      </View>
      <View style={styles.line}>
        <View style={styles.preview}>
          {preview.failed ? <View testID="preview-failed"><ScaledSymbol name={{ ios: "exclamationmark.circle", android: "error" }} size={tokens.sizing.iconInline} tintColor={theme.error} /></View> : null}
          {preview.image ? <ScaledSymbol name={{ ios: "photo", android: "image" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} /> : null}
          <ThemedText numberOfLines={1} themeColor="textSecondary" style={styles.previewText}>{preview.text}</ThemedText>
        </View>
        {unsynced ? <View style={[styles.badge, { backgroundColor: theme.secondary }]}>
          <ThemedText style={[styles.caption, { color: theme.secondaryForeground }]}>{t("whatsappUnsyncedBadge")}</ThemedText>
        </View> : null}
      </View>
    </Pressable>
  );
}

const { caption, "body-compact": compact } = tokens.typography.roles;
const styles = StyleSheet.create({
  row: { minHeight: tokens.sizing.listRowMobileMinHeight, marginHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["3"], borderBottomWidth: tokens.sizing.borderWidth, gap: 2 },
  line: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"] },
  // The name gives way (ends in «…»); the number or username beside it keeps its full width.
  contact: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "baseline", gap: tokens.spacing["2"] },
  name: { flexShrink: 1, fontWeight: "600" },
  secondary: { flexShrink: 0, fontSize: caption.size, lineHeight: caption.lineHeight, fontVariant: ["tabular-nums"] },
  preview: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  previewText: { flexShrink: 1, fontSize: compact.size, lineHeight: compact.lineHeight },
  caption: { fontSize: caption.size, lineHeight: caption.lineHeight, fontVariant: ["tabular-nums"] },
  badge: { borderRadius: tokens.radius.badge, paddingHorizontal: 6, paddingVertical: 2 },
});
