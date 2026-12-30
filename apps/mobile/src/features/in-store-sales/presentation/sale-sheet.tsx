import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { unitsOf } from "@shared/in-store-sale-lines";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { useTheme } from "@mobile/hooks/use-theme";
import { customers } from "@mobile/features/customers/composition";
import { CustomerSheet } from "@mobile/features/customers/ui-composition";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { SaleLines } from "@mobile/features/in-store-sales/presentation/sale-lines";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { Sheet } from "@mobile/features/in-store-sales/presentation/sheet";
import tokens from "../../../../../../docs/design-tokens.json";

/** **Ver venta**: the seller, the customer, the products, the total and **Cobrar**. */
export function SaleSheet({ canCharge, onRegister, onClose }: Readonly<{ canCharge: boolean; onRegister: () => void; onClose: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  const { lines, total, dispatch, seller, sellers, chooseSeller, customer, setCustomer, pending, charge, requestCharge, register } = useInStoreSale();
  const registerState = register.status === "open" ? "open" : register.status === "closed" ? "closed" : "unknown";
  const [choosingCustomer, setChoosingCustomer] = useState(false);
  return <Sheet title={t("inStoreSale.lines.sale")} onClose={onClose}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      <Button variant="outline" onPress={onRegister}>{t(`inStoreSale.register.state.${registerState}`)}</Button>
      <Field>
        <FieldLabel>{t("inStoreSale.seller")}</FieldLabel>
        <OptionSelector fullWidth allowEmpty={false} value={seller.id} onValueChange={(id) => { if (id) chooseSeller(id); }}
          options={sellers.map((person) => ({ value: person.id, label: person.name }))} />
      </Field>
      <View style={styles.row}>
        <View style={styles.flex}>
          <ThemedText type="small" themeColor="textSecondary">{t("inStoreSale.customer.label")}</ThemedText>
          <ThemedText>{customer?.name ?? t("inStoreSale.customer.general")}</ThemedText>
        </View>
        <Button variant="link" onPress={() => setChoosingCustomer(true)}>{t(customer ? "inStoreSale.customer.change" : "inStoreSale.customer.add")}</Button>
      </View>
      <SaleLines lines={lines} dispatch={dispatch} />
    </ScrollView>
    <View style={[styles.footer, { borderTopColor: theme.border }]}>
      <View style={styles.row}>
        <ThemedText themeColor="textSecondary" style={styles.flex}>{t("inStoreSale.lines.products", { count: unitsOf(lines) })}</ThemedText>
        <ThemedText type="title" accessibilityLabel={`${t("inStoreSale.lines.total")} ${money(total)}`} style={styles.figures}>{money(total)}</ThemedText>
      </View>
      {pending > 0 ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("inStoreSale.lines.resolving")}</ThemedText> : null}
      <Button disabled={!canCharge} loading={charge === "waiting"} onPress={requestCharge}>{t("inStoreSale.lines.chargeSale")}</Button>
    </View>
    {choosingCustomer ? <CustomerSheet customer={customer ?? undefined} api={customers} onClose={() => setChoosingCustomer(false)}
      onSelect={(next) => { setCustomer(next); setChoosingCustomer(false); }} onRemove={() => { setCustomer(null); setChoosingCustomer(false); }} /> : null}
  </Sheet>;
}

const styles = StyleSheet.create({
  body: { padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: tokens.spacing["2"] },
  flex: { flex: 1, minWidth: 0 },
  figures: { fontVariant: ["tabular-nums"] },
  footer: { gap: tokens.spacing["2"], padding: tokens.spacing["4"], borderTopWidth: tokens.sizing.borderWidth },
});
