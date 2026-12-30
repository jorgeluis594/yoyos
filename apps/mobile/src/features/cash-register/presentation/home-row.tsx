import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { View, StyleSheet } from "react-native";
import { ListRow } from "@mobile/components/ui/list-row";
import { useTheme } from "@mobile/hooks/use-theme";
import { useCan, useFeature } from "@mobile/features/users/ui-composition";

/** The row of «Caja» in Inicio, for who sells in a business that has the feature. */
export function CashRegisterHomeRow() {
  const feature = useFeature("in_store_sales");
  const sells = useCan("orders.sell");
  const router = useRouter();
  const theme = useTheme();
  const { t } = useTranslation();
  if (!feature || !sells) return null;
  return <>
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }} />
    <ListRow title={t("cashRegister.title")} leading={<SymbolView name={{ ios: "banknote", android: "point_of_sale" }} size={24} tintColor={theme.text} />}
      onPress={() => router.push("/cash-register")} />
  </>;
}
