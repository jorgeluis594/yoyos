import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { placeSearchText, type CustomerDocumentJson } from "@shared/contracts/customers";
import { defaultPhoneCountry, joinPhone } from "@shared/phone";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { ListRow } from "@mobile/components/ui/list-row";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useTheme } from "@mobile/hooks/use-theme";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";
import { createCustomerSearch } from "@mobile/features/customers/application/search-customers";
import { formatPhone, idleSearch, type CustomerSummary, type SearchState } from "@mobile/features/customers/domain/customer";
import type { CustomerApi } from "@mobile/features/customers/infrastructure/customer-api";
import { CustomerForm, type CustomerFormSeed } from "@mobile/features/customers/presentation/customer-form";
import { useCustomerLabels } from "@mobile/features/customers/presentation/customer-labels";
import tokens from "../../../../../../docs/design-tokens.json";

type Props = Readonly<{ customer: DraftCustomer | undefined; api: CustomerApi; onSelect: (customer: DraftCustomer) => void; onRemove: () => void; onClose: () => void }>;

const pickedOf = (summary: CustomerSummary): DraftCustomer & { kind: "picked" } =>
  ({ kind: "picked", customerId: summary.id, name: summary.name, phone: summary.phone ?? "", document: summary.document, lastBilling: summary.lastBilling });

/** The «Cliente» sheet: search by document or phone, pick, or add a Nuevo cliente. Closing it discards only what is inside it. */
export function CustomerSheet({ customer, api, onSelect, onRemove, onClose }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const labels = useCustomerLabels();
  const input = useRef<TextInput>(null);
  const [text, setText] = useState("");
  const [state, setState] = useState<SearchState>(idleSearch);
  const [form, setForm] = useState<CustomerFormSeed | null>(null);
  // What the seller typed in Nuevo cliente, kept while they go back to the search.
  const [kept, setKept] = useState<CustomerFormSeed | null>(null);
  const search = useMemo(() => createCustomerSearch((q, signal) => api.search(q, signal), setState), [api]);
  useEffect(() => search.dispose, [search]);
  const type = (next: string) => { setText(next); search.change(next); };
  const pick = (summary: CustomerSummary) => {
    if (summary.phone) return onSelect(pickedOf(summary));
    setKept(null);
    setForm({ kind: "complete", customerId: summary.id, name: summary.name, document: summary.document, lastBilling: summary.lastBilling });
  };
  const newCustomer = () => {
    const placed = placeSearchText(text, defaultPhoneCountry);
    setForm(kept ?? { kind: "new", name: "", phone: placed?.field === "phone" ? joinPhone(defaultPhoneCountry, placed.value) : "",
      document: placed?.field === "document" ? { type: "national_id", number: placed.value } as CustomerDocumentJson : null });
  };
  // The duplicate check only names the owner; its full data comes from a search by the same phone or document.
  const useExisting = async (existing: { id: string; name: string; by: "phone" | "document"; phone: string; document: CustomerDocumentJson | null }) => {
    const found = await api.search(existing.by === "phone" ? existing.phone : existing.document?.number ?? "");
    const summary = found.success ? found.data.customers.find(entry => entry.id === existing.id) : undefined;
    if (summary) return pick(summary);
    onSelect({ kind: "picked", customerId: existing.id, name: existing.name, phone: existing.phone, document: existing.document, lastBilling: null });
  };
  // The hints before a search stay one muted line; what a search answers is a screen state.
  const hint = state.kind === "idle" ? t("customerSheet.idle") : state.kind === "too_short" ? t("customerSheet.tooShort") : null;
  const rows = state.kind === "results" ? state.customers : state.kind === "searching" ? state.previous : [];
  const answer = state.kind === "searching" ? rows.length === 0 ? <ScreenState status="loading" title={t("customerSheet.searching")} />
    : <ThemedText themeColor="textSecondary" accessibilityLiveRegion="polite">{t("customerSheet.searching")}</ThemedText>
    : state.kind === "empty" ? <ScreenState status="no-results" title={t("customerSheet.empty", { text: state.text })} />
    : state.kind === "no_customers" ? <ScreenState status="empty" title={t("customerSheet.noCustomers")} />
    : state.kind === "error" ? <ScreenState status="error" title={t("customerSheet.error")} onRetry={search.retry} /> : null;
  const offersNew = state.kind === "idle" || state.kind === "empty" || state.kind === "no_customers" || state.kind === "error";
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={onClose} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View style={[styles.grab, { backgroundColor: theme.input }]} />
        <View style={styles.header}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{form?.kind === "complete" ? t("customerSheet.completeCustomer") : form ? t("customerSheet.newCustomer") : t("customerSheetTitle")}</ThemedText>
          <Button variant="ghost" onPress={onClose}>{t("detailClose")}</Button>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          {form ? <CustomerForm key={form.kind === "complete" ? `complete-${form.customerId}` : "new"} seed={form} api={api} onUse={onSelect} onBack={typed => { setKept(typed); setForm(null); }} onUseExisting={useExisting} /> : <>
            {customer ? <View style={styles.current}>
              <ThemedText>{customer.name}{customer.phone ? ` · ${formatPhone(customer.phone)}` : ""}</ThemedText>
              <Button variant="secondary" onPress={() => input.current?.focus()}>{t("customerSheet.changeCustomer")}</Button>
              <Button variant="ghost" onPress={onRemove}>{t("removeCustomer")}</Button>
            </View> : null}
            <Field><FieldLabel>{t("customerSheet.searchLabel")}</FieldLabel>
              <Input ref={input} value={text} onChangeText={type} autoFocus autoCapitalize="characters" autoCorrect={false} maxLength={40} returnKeyType="search" /></Field>
            {hint ? <ThemedText themeColor="textSecondary" accessibilityLiveRegion="polite">{hint}</ThemedText> : null}
            {answer ? <View accessibilityLiveRegion="polite">{answer}</View> : null}
            {rows.length > 0 ? <View style={styles.rows}>{rows.map(row => <ListRow key={row.id} title={row.name} description={labels.identifiers(row) || undefined}
              accessibilityLabel={labels.row(row)} onPress={() => pick(row)} />)}</View> : null}
            {state.kind === "results" && state.truncated ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("customerSheet.truncated")}</ThemedText> : null}
            {/* After a failed search Reintentar is the one primary action. */}
            {offersNew ? <Button variant={state.kind === "error" ? "secondary" : "default"} onPress={newCustomer}>{t("customerSheet.newCustomer")}</Button> : null}
          </>}
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { height: "85%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderTopWidth: tokens.sizing.borderWidth },
  grab: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginTop: tokens.spacing["2"] },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["2"] },
  body: { padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
  current: { gap: tokens.spacing["2"] },
  // The rows reach the sheet's edges, so their text lines up with the search field above.
  rows: { marginHorizontal: -tokens.spacing["4"] },
});
