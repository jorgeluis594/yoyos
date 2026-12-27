import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ListRow } from "@mobile/components/ui/list-row";
import { useTheme } from "@mobile/hooks/use-theme";
import { useCan, useFeature } from "@mobile/features/users/ui-composition";

/** The row of «Venta en tienda» in Inicio, for who may sell in a business with the feature. */
export function InStoreSaleHomeRow() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const on = useFeature("in_store_sales");
  const sells = useCan("orders.sell");
  if (!on || !sells) return null;
  return <>
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }} />
    <ListRow title={t("inStoreSale.title")} leading={<SymbolView name={{ ios: "storefront", android: "storefront" }} size={24} tintColor={theme.text} />}
      onPress={() => router.push("/in-store-sale")} />
  </>;
}
