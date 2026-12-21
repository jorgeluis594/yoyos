/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import type { OrderMark as OrderMarkData } from "@mobile/features/whatsapp/domain/chat-orders";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Creó el pedido #1048» under the incoming message that wrote it; pressing opens the order. */
export function OrderMark({ mark, onPress }: Readonly<{ mark: OrderMarkData; onPress: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const text = t(mark.kind === "created" ? "whatsappOrderCreated" : "whatsappOrderChanged", { number: mark.number });
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t("whatsappOrderOpenSpoken", { mark: text })} onPress={onPress}
      style={({ pressed }) => [styles.mark, { backgroundColor: pressed ? theme.backgroundSelected : "transparent" }]}>
      <SymbolView name={{ ios: "bag", android: "shopping_bag" }} size={tokens.sizing.iconInline + 2} tintColor={theme.primary} />
      <ThemedText style={{ color: theme.primary }}>{text}</ThemedText>
      <SymbolView name={{ ios: "chevron.right", android: "chevron_right" }} size={tokens.sizing.iconInline} tintColor={theme.primary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  mark: {
    alignSelf: "flex-start", minHeight: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"],
    marginHorizontal: tokens.spacing["3"], paddingHorizontal: tokens.spacing["2"], borderRadius: tokens.radius.overlay,
  },
});
