import { StyleSheet, View } from "react-native";
import { ThemedText } from "@mobile/components/themed-text";
import { SendIcon } from "@mobile/features/whatsapp/presentation/message-status";
import type { SendState } from "@mobile/features/whatsapp/domain/outgoing-message";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";
import type { ReactNode } from "react";

export type MessageBubbleProps = Readonly<{
  incoming: boolean;
  text: string | null;
  /** Time inside the bubble, or «Fecha desconocida». */
  time: string;
  /** «Recibido, 12:45»: what a screen reader says for the time. */
  spokenTime: string;
  notice: Readonly<{ label: string; spoken: string }> | null;
  /** True when the previous message was written by the other side, so the bubbles get more air. */
  turn: boolean;
  /** The state shown beside the time of an outgoing message; incoming ones have none. */
  send?: SendState | null;
  /** An image of the message, rendered above the text. */
  media?: ReactNode;
  testID?: string | undefined;
}>;

/** Incoming bubbles on the left, outgoing on the right, with the time at the bottom right. */
export function MessageBubble({ incoming, text, time, spokenTime, notice, turn, send = null, media, testID }: MessageBubbleProps) {
  const theme = useTheme();
  // A text notice is one screen-reader element so the label is read with the message; an image keeps its button reachable.
  const oneElement = notice !== null && media === undefined;
  return (
    <View testID={testID ?? (incoming ? "incoming-message" : "outgoing-message")}
      style={[styles.bubble, incoming ? styles.incoming : styles.outgoing, turn && styles.turn,
        { backgroundColor: incoming ? theme.backgroundElement : theme.backgroundSelected },
        notice !== null && { backgroundColor: theme.warningSurface, borderWidth: 2, borderColor: theme.warning }]}
      accessible={oneElement ? true : undefined}
      accessibilityLabel={oneElement ? `${notice.spoken}. ${text ?? ""}. ${spokenTime}` : undefined}>
      {notice !== null ? <ThemedText type="small" accessibilityLabel={notice.spoken} style={{ color: theme.warning }}>{notice.label}</ThemedText> : null}
      {media}
      {text ? <ThemedText>{text}</ThemedText> : null}
      <View style={styles.meta}>
        <ThemedText themeColor="textSecondary" accessibilityLabel={spokenTime} style={styles.time}>{time}</ThemedText>
        {send !== null ? <SendIcon send={send} /> : null}
      </View>
    </View>
  );
}

const { caption } = tokens.typography.roles;
const styles = StyleSheet.create({
  bubble: { maxWidth: "80%", marginHorizontal: tokens.spacing["4"], marginTop: tokens.spacing["1"], paddingHorizontal: tokens.spacing["3"], paddingVertical: tokens.spacing["2"], borderRadius: tokens.radius.overlay, gap: tokens.spacing["1"] },
  incoming: { alignSelf: "flex-start" },
  outgoing: { alignSelf: "flex-end" },
  turn: { marginTop: tokens.spacing["3"] },
  meta: { alignSelf: "flex-end", flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  time: { fontSize: caption.size, lineHeight: caption.lineHeight, fontVariant: ["tabular-nums"] },
});
