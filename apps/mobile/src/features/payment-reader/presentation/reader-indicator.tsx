import { Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import type { ReaderController } from "../application/reader-controller";
import { agoText } from "./reader-labels";
import { useReaderState } from "./use-reader-state";

/** The Home row of the reader: hidden unless the reader is on; its status is always text, never color alone. */
export function ReaderIndicator({ controller, onPress }: Readonly<{ controller: ReaderController | null; onPress: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const { status, now } = useReaderState(controller);
  if (status === null || (status.kind !== "active" && status.kind !== "stopped")) return null;

  const warning = status.kind === "stopped" || status.unsent !== null;
  const text = status.kind === "stopped" ? t("paymentReaderIndicatorStopped")
    : status.unsent ? t("paymentReaderIndicatorUnsent")
    : status.lastReceived ? t("paymentReaderIndicatorActive", { ago: agoText(t, status.lastReceived.at, now) })
    : t("paymentReaderIndicatorNoPayments");

  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={text}
    onPress={onPress}
    style={[styles.row, { backgroundColor: warning ? theme.warningSurface : theme.backgroundElement }]}
  >
    <ThemedText type="small" style={warning ? { color: theme.warning } : undefined}>{text}</ThemedText>
  </Pressable>;
}

const styles = StyleSheet.create({ row: { minHeight: 48, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 8, justifyContent: "center" } });
