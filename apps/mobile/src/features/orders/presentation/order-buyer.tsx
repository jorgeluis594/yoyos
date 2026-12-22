import { StyleSheet, View, type StyleProp, type TextStyle } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { orderBuyerLabel } from "@shared/order-buyer-label";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";

type Props = Readonly<{ buyer: OrderAggregateResponse["buyer"]; buyerContact: OrderAggregateResponse["buyerContact"]; source: OrderAggregateResponse["source"]; style?: StyleProp<TextStyle>; labelled?: boolean }>;

// Text follows `orderBuyerLabel`; "Público general" is only for orders without an OrderBuyer, and a buyer with nothing to show leaves only the mark.
export function OrderBuyerName({ buyer, buyerContact, source, style, labelled }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const text = buyer === null ? t("generalPublic") : buyerText(orderBuyerLabel(buyer, buyerContact));
  return <View style={styles.row}>
    {source === "whatsapp" ? <View accessible accessibilityRole="image" accessibilityLabel="WhatsApp">
      <ScaledSymbol name={{ ios: "message.fill", android: "chat" }} size={18} tintColor={theme.success} /></View> : null}
    {text !== null ? <ThemedText style={[styles.text, style]} accessibilityLabel={labelled ? `${t("detailBuyer")}: ${text}` : undefined}>{text}</ThemedText> : null}
  </View>;
}

function buyerText(label: ReturnType<typeof orderBuyerLabel>): string | null {
  if (label.kind === "name") return label.name;
  if (label.kind === "phone") return formatPhone(label.phone);
  return label.kind === "username" ? `@${label.username}` : null;
}

const styles = StyleSheet.create({ row: { flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }, text: { flexShrink: 1 } });
