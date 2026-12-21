import { Linking, Pressable, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { ThemedText } from "@mobile/components/themed-text";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import { CurrentCustomerLine } from "@mobile/features/orders/presentation/current-customer-line";
import { OrderBuyerName } from "@mobile/features/orders/presentation/order-buyer";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Cliente»: the buyer, their phone as a call link and the current customer data line. */
export function OrderDetailCustomerCard({ order }: { order: OrderAggregateResponse }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const phone = order.buyer?.name ? order.buyer.phone : null;
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View style={styles.header}><ThemedText type="subtitle" accessibilityRole="header">{t("orderDetail.customer.title")}</ThemedText></View>
    <OrderBuyerName buyer={order.buyer} buyerContact={order.buyerContact} source={order.source} />
    {phone ? <Pressable accessibilityRole="link" accessibilityLabel={t("orderDetail.customer.call", { phone: formatPhone(phone) })}
      onPress={() => void Linking.openURL(`tel:${phone}`).catch(() => undefined)}
      style={({ pressed }) => [styles.phone, { opacity: pressed ? 0.7 : 1 }]}>
      <ThemedText style={{ color: theme.primary }}>{formatPhone(phone)}</ThemedText>
    </Pressable> : null}
    <CurrentCustomerLine orderId={order.id} buyer={order.buyer} />
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: tokens.radius.card, paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["1"], paddingBottom: tokens.spacing["4"], gap: tokens.spacing["1"] },
  header: { minHeight: tokens.sizing.touchTargetMinSize, justifyContent: "center" },
  phone: { minHeight: tokens.sizing.touchTargetMinSize, justifyContent: "center", alignSelf: "flex-start" },
});
