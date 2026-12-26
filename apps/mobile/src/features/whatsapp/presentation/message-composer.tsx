import { useSyncExternalStore, type Ref } from "react";
import { StyleSheet, View, useWindowDimensions, type TextInput } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Textarea } from "@mobile/components/ui/textarea";
import type { WhatsAppRuntime } from "@mobile/features/whatsapp/composition";
import { MAX_TEXT_LENGTH } from "@mobile/features/whatsapp/domain/outgoing-message";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** Lines the box grows to before it scrolls inside (initial value, adjustable). */
const maxLines = 5;

/** The text box fixed at the bottom of a chat, with **Enviar**. */
export function MessageComposer({ drafts, chatId, onSend, saving, blockedReason, saveFailed, inputRef, onWritingChange, oneLine = false }: Readonly<{
  /** The box's text is the chat's draft, which outlives the screen. */
  drafts: WhatsAppRuntime["drafts"];
  chatId: string;
  onSend: () => void;
  /** The previous message is being stored: taps are ignored until it is. */
  saving: boolean;
  /** The connection notice that blocks sending, or undefined when it can send. */
  blockedReason: string | undefined;
  saveFailed: boolean;
  inputRef?: Ref<TextInput>;
  /** The box gained or lost the focus. */
  onWritingChange?: (writing: boolean) => void;
  /** Keeps a box with a draft at one line while there is no room for more. */
  oneLine?: boolean;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const value = useSyncExternalStore(drafts.subscribe, () => drafts.get(chatId));
  const text = value.trim();
  const tooLong = text.length > MAX_TEXT_LENGTH;
  const maxHeight = tokens.typography.roles.body.lineHeight * (oneLine && value !== "" ? 1 : maxLines) * fontScale + tokens.spacing["2"] * 2 + tokens.sizing.focusWidth * 2;
  return (
    <View style={[styles.composer, { backgroundColor: theme.background, borderTopColor: theme.border }]}>
      {saveFailed ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("whatsappSaveFailed")}</ThemedText> : null}
      {tooLong ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("whatsappTextTooLong", { max: MAX_TEXT_LENGTH })}</ThemedText> : null}
      <View style={styles.row}>
        <Textarea ref={inputRef} onFocus={() => onWritingChange?.(true)} onBlur={() => onWritingChange?.(false)} value={value} onChangeText={(next) => drafts.set(chatId, next)} invalid={tooLong}
          placeholder={t("whatsappComposerPlaceholder")} accessibilityLabel={t("whatsappComposerPlaceholder")}
          style={[styles.box, { maxHeight }]} />
        <Button disabled={text === "" || tooLong || saving || blockedReason !== undefined} accessibilityHint={blockedReason} onPress={onSend}>
          {t("whatsappSend")}
        </Button>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  composer: { paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["2"], gap: tokens.spacing["1"], borderTopWidth: tokens.sizing.borderWidth },
  row: { flexDirection: "row", alignItems: "flex-end", gap: tokens.spacing["2"] },
  box: { flex: 1, minHeight: tokens.sizing.touchTargetMinSize },
});
