/** @jsxImportSource react */
import { ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useCan } from "@mobile/features/users/ui-composition";
import { kindLabelKey, movementDate, originLabelKey, signedQuantity, variantLabel, type StockMovement } from "../domain/stock-movement";
import { StockSheetFrame } from "./stock-sheet-frame";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Venta · WhatsApp» or «Venta manual» for a sale, the plain type otherwise. */
export function useKindText() {
  const { t } = useTranslation();
  return (movement: Pick<StockMovement, "kind" | "saleOrigin">) => {
    if (movement.kind === "sale" && movement.saleOrigin === "manual") return t("stockKind_saleManual");
    const origin = originLabelKey(movement.saleOrigin);
    return origin ? `${t(kindLabelKey(movement.kind))} · ${t(origin)}` : t(kindLabelKey(movement.kind));
  };
}

export function useActorText() {
  const { t } = useTranslation();
  return (actor: StockMovement["actor"]) => actor.kind === "customer" ? t("stockActorCustomer") : actor.kind === "deleted_account" ? t("stockActorDeleted") : actor.kind === "user" && actor.name ? actor.name : t("stockActorNone");
}

/** Full detail of one movement: date and time, note, user and, for an order, the way to open it. */
export function StockMovementSheet({ movement, onViewOrder, onClose }: { movement: StockMovement; onViewOrder: (orderId: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const kindText = useKindText();
  const actorText = useActorText();
  const order = movement.order;
  const viewsOrders = useCan("orders.view");
  const rows: readonly (readonly [string, string])[] = [
    [t("stockDetailDate"), movementDate(movement.createdAt)],
    [t("stockDetailType"), kindText(movement)],
    ...(movement.warehouse ? [[t("stockWarehouse"), movement.warehouse.name] as const] : []),
    [t("stockDetailQuantity"), signedQuantity(movement.quantity)],
    [t("stockDetailStock"), String(movement.resultingStock)],
    [t("stockDetailNote"), movement.note ?? "—"],
    [t("stockDetailUser"), actorText(movement.actor)],
  ];
  return <StockSheetFrame title={variantLabel(movement.variant)} height="70%" onClose={onClose}>
    <ScrollView contentContainerStyle={styles.body}>
      {rows.map(([label, value]) => <View key={label} style={styles.field}>
        <ThemedText type="small" themeColor="textSecondary">{label}</ThemedText>
        <ThemedText>{value}</ThemedText>
      </View>)}
      {/* Whoever does not see orders reads its number only. */}
      {order ? viewsOrders ? <Button variant="secondary" onPress={() => onViewOrder(order.id)}>{t("stockViewOrder", { number: order.number })}</Button>
        : <ThemedText>{t("stockOrderNumber", { number: order.number })}</ThemedText> : null}
    </ScrollView>
  </StockSheetFrame>;
}

const styles = StyleSheet.create({
  body: { padding: tokens.spacing["4"], gap: tokens.spacing["4"] },
  field: { gap: tokens.spacing["1"] },
});
