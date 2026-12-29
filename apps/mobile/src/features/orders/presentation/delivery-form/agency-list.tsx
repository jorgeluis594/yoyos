import { useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { filterAgencies } from "@shared/agency-search";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import { DeliveryOptionList } from "@mobile/features/orders/presentation/delivery-form/delivery-option-list";
import type { FormAgency } from "@mobile/features/orders/presentation/order-delivery-form";

/** A short list is shown as it is; from this size it opens in its own screen, with a search. */
const inlineLimit = 8;

/** The agencies of the chosen option, each with name, address and district. Give it a key per district and option, so a search never outlives them. */
export function AgencyList({ agencies, value, disabled = false, onChange }: {
  agencies: readonly FormAgency[]; value: string; disabled?: boolean; onChange: (id: string) => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const chosen = agencies.find(agency => agency.id === value);
  const item = (agency: FormAgency) => ({ key: agency.id, title: `${agency.name} · ${agency.courier}`, price: "",
    details: [...(agency.current ? [t("deliveryForm.currentAgency")] : []), `${agency.district}, ${agency.province} · ${agency.address}`] });
  if (agencies.length <= inlineLimit)
    return <DeliveryOptionList label={t("deliveryForm.agency")} options={agencies.map(item)} value={value} disabled={disabled} onChange={onChange} />;
  const found = filterAgencies(agencies.map(agency => ({ ...agency, location: { district: agency.district, province: agency.province } })), query);
  const close = () => { setOpen(false); setQuery(""); };
  return <View style={styles.section}>
    {chosen ? <DeliveryOptionList label={t("deliveryForm.agency")} options={[item(chosen)]} value={value} disabled={disabled} onChange={() => setOpen(true)} /> : null}
    <Button variant="secondary" disabled={disabled} onPress={() => setOpen(true)}>{t(chosen ? "deliveryForm.changeAgency" : "deliveryForm.pickAgency")}</Button>
    <Modal visible={open} animationType="slide" onRequestClose={close}>
      <SafeAreaView style={[styles.page, { backgroundColor: theme.background }]}>
        <View style={styles.header}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t("deliveryForm.agency")}</ThemedText>
          <Button variant="ghost" onPress={close}>{t("detailClose")}</Button>
        </View>
        <Input value={query} onChangeText={setQuery} accessibilityLabel={t("deliveryForm.searchAgencies", { count: agencies.length })}
          placeholder={t("deliveryForm.searchAgencies", { count: agencies.length })} />
        <FlatList testID="agency-results" data={found} keyExtractor={agency => agency.id} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.results}
          renderItem={({ item: agency }) => <DeliveryOptionList label={agency.name} options={[item(agency)]} value={value}
            onChange={id => { onChange(id); close(); }} />}
          ListEmptyComponent={<ThemedText>{t("deliveryForm.noAgencyMatches")}</ThemedText>} />
      </SafeAreaView>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  page: { flex: 1, padding: 16, gap: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8 },
  flex: { flex: 1 },
  results: { gap: 8, paddingBottom: 24 },
});
