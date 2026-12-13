import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";
import { ThemedText } from "@mobile/components/themed-text";
import { DeliveryRow } from "@mobile/features/orders/presentation/order-delivery-parts";
import { announceFocus } from "@mobile/features/products/presentation/announce-focus";
import { customers } from "@mobile/features/customers/composition";
import { formatPhone } from "@mobile/features/customers/domain/customer";
import { CustomerSheet } from "@mobile/features/customers/presentation/customer-sheet";
import { useCustomerLabels } from "@mobile/features/customers/presentation/customer-labels";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type Props = Readonly<{ customer: DraftCustomer | undefined; busy: boolean; onChange: (customer: DraftCustomer | undefined) => void }>;

/** Optional customer of a sale being built: searched and picked, or a Nuevo cliente core resolves when the sale is saved; without it the sale stays "Público general". */
export function OrderCustomerCard({ customer, busy, onChange }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const labels = useCustomerLabels();
  const [open, setOpen] = useState(false);
  const opener = useRef<View>(null);
  // The sheet is a dialog: closing it hands the screen reader back to the row that opened it.
  const close = () => { setOpen(false); setTimeout(() => announceFocus(opener.current), 0); };
  const second = customer?.kind === "new" ? (customer.document ? labels.document(customer.document) : t("customerSheet.newBadge"))
    : customer?.document ? labels.document(customer.document) : null;
  const billing = customer?.kind === "picked" && customer.lastBilling ? labels.billing(customer.lastBilling) : null;
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View ref={opener} collapsable={false}>
      <DeliveryRow symbol={{ ios: "person", android: "person" }} label={t('customerOptional')} disabled={busy} onPress={() => setOpen(true)}
        value={customer ? `${customer.name} · ${formatPhone(customer.phone)}` : t('addCustomer')} muted={!customer} />
    </View>
    {customer ? <View style={styles.lines}>
      {second ? <ThemedText type="small" themeColor="textSecondary">{second}</ThemedText> : null}
      {billing ? <ThemedText type="small" themeColor="textSecondary">{billing}</ThemedText> : null}
    </View> : <ThemedText type="small" themeColor="textSecondary" style={styles.lines}>{t('customerEmptyHint')}</ThemedText>}
    {open ? <CustomerSheet customer={customer} api={customers} onClose={close}
      onSelect={next => { onChange(next); close(); }} onRemove={() => { onChange(undefined); close(); }} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, paddingHorizontal: 16, paddingVertical: 4 },
  lines: { paddingBottom: 8, gap: 2 },
});
