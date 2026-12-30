import { useEffect, useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ListRow } from "@mobile/components/ui/list-row";
import { useTheme } from "@mobile/hooks/use-theme";
import { useAccess, useCan, useFeature } from "@mobile/features/users/ui-composition";
import { keptCharges } from "@mobile/features/in-store-sales/kept-charge-composition";

/** The row of «Venta en tienda» in Inicio, for who may sell in a business with the feature. */
export function InStoreSaleHomeRow() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const on = useFeature("in_store_sales");
  const sells = useCan("orders.sell");
  const { state } = useAccess();
  const companyId = state.status === "ready" ? state.company.id : "";
  const personId = state.status === "ready" ? state.user.id : "";
  // A charge that has not ended yet is said here until it does.
  const review = useSyncExternalStore(keptCharges.subscribe, () => keptCharges.has({ companyId, personId }));
  useEffect(() => { if (on && sells && personId) void keptCharges.refresh({ companyId, personId }); }, [on, sells, companyId, personId]);
  if (!on || !sells) return null;
  return <>
    <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: theme.border }} />
    <ListRow title={t("inStoreSale.title")} {...(review ? { description: t("inStoreSale.review") } : {})} leading={<SymbolView name={{ ios: "storefront", android: "storefront" }} size={24} tintColor={theme.text} />}
      onPress={() => router.push("/in-store-sale")} />
  </>;
}
