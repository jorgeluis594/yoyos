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
  const created = mark.kind === "created";
  const text = t(created ? "whatsappOrderCreated" : "whatsappOrderChanged", { number: mark.number });
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={t(created ? "whatsappOrderCreatedSpoken" : "whatsappOrderChangedSpoken", { number: mark.number })} onPress={onPress}
      style={({ pressed }) => [styles.mark, { backgroundColor: pressed ? theme.backgroundSelected : "transparent" }]}>
      <SymbolView name={{ ios: "bag", android: "shopping_bag" }} size={tokens.sizing.iconInline + 2} tintColor={theme.primary} />
      <ThemedText style={[styles.text, { color: theme.primary }]}>{text}</ThemedText>
      <SymbolView name={{ ios: "chevron.right", android: "chevron_right" }} size={tokens.sizing.iconInline} tintColor={theme.primary} />
    </Pressable>
  );
}

const { label } = tokens.typography.roles;
const styles = StyleSheet.create({
  mark: {
    alignSelf: "flex-start", minHeight: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"],
    // Starts at 28 dp like the mock: the bubble's 16 dp margin plus 12 dp of padding.
    marginHorizontal: tokens.spacing["4"], paddingHorizontal: tokens.spacing["3"], borderRadius: tokens.radius.overlay,
  },
  text: { fontSize: label.size, lineHeight: label.lineHeight, fontWeight: "500" },
});
