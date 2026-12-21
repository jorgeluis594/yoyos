/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Linking, Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { orderBuyerLabel } from "@shared/order-buyer-label";
import { ThemedText } from "@mobile/components/themed-text";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import { CurrentCustomerLine } from "@mobile/features/orders/presentation/current-customer-line";
import { DetailCard } from "@mobile/features/orders/presentation/order-detail-card";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Cliente»: the buyer, their phone as a call link and the current customer data line. */
export function OrderDetailCustomerCard({ order }: { order: OrderAggregateResponse }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const label = orderBuyerLabel(order.buyer, order.buyerContact);
  const name = label.kind === "name" ? label.name : label.kind === "username" ? `@${label.username}` : null;
  const phone = order.buyer?.phone ?? (label.kind === "phone" ? label.phone : null);
  if (!name && !phone) return null;
  return <DetailCard title={t("orderDetail.customer.title")}>
    {name ? <ThemedText selectable>{name}</ThemedText> : null}
    {phone ? <Pressable accessibilityRole="link" accessibilityLabel={t("orderDetail.customer.call", { phone: formatPhone(phone) })}
      onPress={() => void Linking.openURL(`tel:${phone}`).catch(() => undefined)}
      style={({ pressed }) => [styles.phone, { opacity: pressed ? 0.7 : 1 }]}>
      <ThemedText style={{ color: theme.primary, fontWeight: "500" }}>{formatPhone(phone)}</ThemedText>
    </Pressable> : null}
    <CurrentCustomerLine orderId={order.id} buyer={order.buyer} />
  </DetailCard>;
}

const styles = StyleSheet.create({
  phone: { minHeight: tokens.sizing.touchTargetMinSize, marginVertical: -tokens.spacing["2"], justifyContent: "center", alignSelf: "flex-start" },
});
