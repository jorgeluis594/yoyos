import { useEffect, useMemo, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { placeSearchText, type CustomerDocumentJson } from "@shared/contracts/customers";
import { defaultPhoneCountry, joinPhone } from "@shared/phone";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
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
  const status = state.kind === "idle" ? t("customerSheet.idle") : state.kind === "too_short" ? t("customerSheet.tooShort")
    : state.kind === "searching" ? t("customerSheet.searching") : state.kind === "empty" ? t("customerSheet.empty", { text: state.text })
    : state.kind === "no_customers" ? t("customerSheet.noCustomers") : state.kind === "error" ? t("customerSheet.error") : null;
  const rows = state.kind === "results" ? state.customers : state.kind === "searching" ? state.previous : [];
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
            {status ? <ThemedText themeColor="textSecondary" accessibilityLiveRegion="polite">{status}</ThemedText> : null}
            {state.kind === "error" ? <Button variant="secondary" onPress={search.retry}>{t("customerSheet.retry")}</Button> : null}
            {rows.map(row => <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={labels.row(row)} onPress={() => pick(row)}
              style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.backgroundSelected : "transparent", borderColor: theme.border }]}>
              <ThemedText>{row.name}</ThemedText>
              {labels.identifiers(row) ? <ThemedText type="small" themeColor="textSecondary">{labels.identifiers(row)}</ThemedText> : null}
            </Pressable>)}
            {state.kind === "results" && state.truncated ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("customerSheet.truncated")}</ThemedText> : null}
            {offersNew ? <Button onPress={newCustomer}>{t("customerSheet.newCustomer")}</Button> : null}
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
  grab: { width: 36, height: 4, borderRadius: 2, alignSelf: "center", marginTop: 8 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  body: { padding: 16, gap: 12 },
  current: { gap: 8 },
  row: { minHeight: 48, justifyContent: "center", paddingVertical: 8, borderBottomWidth: tokens.sizing.borderWidth },
});
