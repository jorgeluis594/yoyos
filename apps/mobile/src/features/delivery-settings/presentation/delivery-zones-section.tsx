import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { DeliveryOptionsResponse, ZoneOptionContract } from "@shared/contracts/delivery-settings";
import { lacksAgencies } from "@mobile/features/delivery-settings/application/delivery-settings";
import { usePlaces } from "@mobile/components/places";
import { zoneEntries } from "@mobile/components/zone-entries";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ListRow } from "@mobile/components/ui/list-row";
import { useTheme } from "@mobile/hooks/use-theme";

const money = (amount: number) => `S/ ${amount.toFixed(2)}`;

/** What an option's row says: the lines under its name, its price and the same words for a screen reader. */
export function optionSummary(option: ZoneOptionContract, couriers: DeliveryOptionsResponse["couriers"], t: TFunction) {
  const price = option.price === null ? t("zonesUnpriced") : option.price.amount === 0 ? t("optionFree") : money(option.price.amount);
  const under = [
    ...(option.price !== null && option.deliveryPayment === "at_destination" ? [t("optionPaidAtDestination")] : []),
    ...(option.extraFee ? [`${option.extraFee.name} · ${money(option.extraFee.amount.amount)}${option.extraFee.payment === "at_destination" ? ` · ${t("optionPaidAtDestination")}` : ""}`] : []),
  ];
  const method = t(option.method === "home" ? "optionHome" : "optionAgency");
  const days = option.dispatch?.weekdays ?? [];
  const transit = option.dispatch === null ? null : option.dispatch.transitDays === 0 ? t("arrivesSameDay") : t("arrivesIn", { count: option.dispatch.transitDays });
  const notes = [
    ...(option.enabled ? [] : [t("optionInactive")]),
    ...(lacksAgencies(option, couriers) ? [t("noAgencies")] : []),
    ...(option.method === "agency" && option.courierId === null ? [t("courierRequired")] : []),
  ];
  const lines = (dispatch: string) => [[method, dispatch, transit].filter(Boolean).join(" · "), ...notes];
  return {
    price, under,
    description: lines(days.length > 0 ? days.map(day => t(`dayShort_${day}`)).join(" ") : t("noDispatchDays")).join("\n"),
    // Some notes are whole sentences; their period must not double up with the separator.
    label: [option.name, ...lines(days.length > 0 ? days.map(day => t(`dayName_${day}`)).join(", ") : t("noDispatchDays")), price, ...under]
      .map(part => part.replace(/\.$/, "")).join(". "),
  };
}

export function DeliveryZonesSection({ options, disabled, onEditZone, onEditOption }: Readonly<{
  options: DeliveryOptionsResponse; disabled: boolean;
  /** A null zone or option id creates it. */
  onEditZone: (zoneId: string | null) => void; onEditOption: (zoneId: string, optionId: string | null) => void;
}>) {
  const { t } = useTranslation();
  // The zones are only read for a country with a catalog.
  const locations = usePlaces()!;
  const theme = useTheme();
  return <View testID="delivery-zones" style={styles.section}>
    <ThemedText type="subtitle" accessibilityRole="header">{t("zonesTitle")}</ThemedText>
    {options.zones.length === 0 ? <ThemedText themeColor="textSecondary">{t("zonesEmpty")}</ThemedText> : null}
    {options.zones.map(zone => <View key={zone.id} style={[styles.zone, { borderColor: theme.input }]}>
      <ThemedText style={styles.name}>{zone.name}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">{zoneEntries(zone, t, locations)}</ThemedText>
      {zone.enabled ? null : <ThemedText type="small">{t("zonesInactive")}</ThemedText>}
      <Button variant="secondary" disabled={disabled} accessibilityLabel={t("zonesEditNamed", { name: zone.name })} onPress={() => onEditZone(zone.id)}>{t("zonesEdit")}</Button>
      {zone.options.length === 0 ? <ThemedText type="small" themeColor="textSecondary">{t("zoneNoOptions")}</ThemedText> : null}
      {zone.options.map(option => {
        const summary = optionSummary(option, options.couriers, t);
        return <ListRow key={option.id} title={option.name} description={summary.description} accessibilityLabel={summary.label}
          onPress={() => { if (!disabled) onEditOption(zone.id, option.id); }}
          trailing={<View style={styles.price}><ThemedText type="small" style={styles.name}>{summary.price}</ThemedText>
            {summary.under.map(line => <ThemedText key={line} type="small" themeColor="textSecondary" style={styles.under}>{line}</ThemedText>)}</View>} />;
      })}
      <Button variant="ghost" disabled={disabled} accessibilityLabel={t("optionAddNamed", { name: zone.name })} onPress={() => onEditOption(zone.id, null)}>{t("optionAdd")}</Button>
    </View>)}
    <Button variant="secondary" disabled={disabled} onPress={() => onEditZone(null)}>{t("zonesAdd")}</Button>
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 12 }, zone: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 16, gap: 8 },
  name: { fontWeight: "600" }, price: { alignItems: "flex-end", maxWidth: "45%" }, under: { textAlign: "right" } });
