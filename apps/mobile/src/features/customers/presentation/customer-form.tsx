import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { customerDocumentSchema, customerDocumentTypes, type CustomerDocumentJson } from "@shared/contracts/customers";
import { internationalPhonePattern } from "@shared/phone";
import type { OrderBilling } from "@shared/orders-billing";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { PhoneField } from "@mobile/components/phone-field";
import type { DraftCustomer } from "@mobile/features/orders/domain/order-draft";
import type { CustomerApi } from "@mobile/features/customers/infrastructure/customer-api";
import { useCustomerLabels } from "@mobile/features/customers/presentation/customer-labels";
import tokens from "../../../../../../docs/design-tokens.json";

/** A customer the seller is naming: «Nuevo cliente», or «Completar cliente» for a picked customer that has no phone yet. */
export type CustomerFormSeed =
  | Readonly<{ kind: "new"; name: string; phone: string; document: CustomerDocumentJson | null }>
  | Readonly<{ kind: "complete"; customerId: string; name: string; document: CustomerDocumentJson | null; lastBilling: OrderBilling | null }>;

type Existing = Readonly<{ id: string; name: string; by: "phone" | "document"; phone: string; document: CustomerDocumentJson | null }>;
type Props = Readonly<{ seed: CustomerFormSeed; api: CustomerApi; onUse: (customer: DraftCustomer) => void; onBack: (typed: CustomerFormSeed | null) => void; onUseExisting: (existing: Existing) => Promise<void> }>;

/** Name, phone and optional document. «Usar cliente» validates in place and, for a new customer, asks core whether the phone or document already belongs to someone. */
export function CustomerForm({ seed, api, onUse, onBack, onUseExisting }: Props) {
  const { t } = useTranslation();
  const labels = useCustomerLabels();
  const [name, setName] = useState(seed.name);
  const [phone, setPhone] = useState(seed.kind === "new" ? seed.phone : "");
  const [documentType, setDocumentType] = useState<CustomerDocumentJson["type"]>(seed.document?.type ?? "national_id");
  const [documentNumber, setDocumentNumber] = useState(seed.document?.number ?? "");
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [existing, setExisting] = useState<Existing | null>(null);
  const typedDocument = documentNumber.trim() ? customerDocumentSchema.safeParse({ type: documentType, number: documentNumber }) : null;
  const nameError = submitted && !name.trim();
  const phoneError = submitted && !internationalPhonePattern.test(phone);
  const documentError = submitted && typedDocument !== null && !typedDocument.success;
  const edit = <T,>(set: (value: T) => void) => (value: T) => { set(value); setExisting(null); };
  const use = async () => {
    setSubmitted(true);
    if (!name.trim() || !internationalPhonePattern.test(phone) || (typedDocument && !typedDocument.success)) return;
    if (seed.kind === "complete") return onUse({ kind: "picked", customerId: seed.customerId, name: name.trim(), phone, document: seed.document, lastBilling: seed.lastBilling });
    const document = typedDocument?.success ? typedDocument.data : null;
    setBusy(true);
    const found = await api.conflicts({ phone, document });
    setBusy(false);
    // The check is a courtesy: when it fails the sale saves with the typed customer and core resolves it.
    if (found.success && (found.data.byPhone || found.data.byDocument)) {
      const byPhone = found.data.byPhone;
      const match = byPhone ?? found.data.byDocument!;
      return setExisting({ id: match.id, name: match.name, by: byPhone ? "phone" : "document", phone, document });
    }
    onUse({ kind: "new", name: name.trim(), phone, document });
  };
  return <View style={styles.form}>
    <FieldGroup>
      <Field required invalid={nameError}><FieldLabel>{t("customerName")}</FieldLabel>
        <Input value={name} onChangeText={edit(setName)} invalid={nameError} autoCapitalize="words" maxLength={120} />
        {nameError ? <FieldError>{t("customerNameRequired")}</FieldError> : null}</Field>
      <PhoneField testID="customer-phone" label={t("customerPhone")} value={phone} required invalid={phoneError} onChange={edit(setPhone)} />
      {seed.kind === "new" ? <>
        <Field><FieldLabel>{t("customerSheet.documentLabel")}</FieldLabel>
          <OptionSelector testID="customer-document-type" value={documentType} onValueChange={next => edit(setDocumentType)(next as CustomerDocumentJson["type"] ?? "national_id")}
            options={customerDocumentTypes.map(type => ({ value: type, label: t(`customerSheet.documentTypes.${type}`) }))} /></Field>
        <Field invalid={documentError}><FieldLabel>{t("customerSheet.documentNumber")}</FieldLabel>
          <Input value={documentNumber} onChangeText={edit(setDocumentNumber)} invalid={documentError} autoCapitalize="characters" maxLength={20} />
          {documentError ? <FieldError>{t("customerSheet.documentInvalid")}</FieldError> : null}</Field>
      </> : seed.document ? <ThemedText type="small" themeColor="textSecondary">{labels.document(seed.document)}</ThemedText> : null}
    </FieldGroup>
    {existing ? <View style={styles.exists} accessibilityLiveRegion="polite">
      <ThemedText accessibilityRole="alert">{t(existing.by === "phone" ? "customerSheet.existsByPhone" : "customerSheet.existsByDocument", { name: existing.name })}</ThemedText>
      <Button disabled={busy} onPress={() => { setBusy(true); void onUseExisting(existing).finally(() => setBusy(false)); }}>{t("customerSheet.useExisting", { name: existing.name })}</Button>
    </View> : null}
    {busy ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("customerSheet.checking")}</ThemedText> : null}
    <Button disabled={busy} onPress={() => void use()}>{t("customerSheet.useCustomer")}</Button>
    <Button variant="ghost" onPress={() => onBack(seed.kind === "new" ? { kind: "new", name, phone, document: typedDocument?.success ? typedDocument.data : null } : null)}>{t("customerSheet.back")}</Button>
  </View>;
}

const styles = StyleSheet.create({ form: { gap: tokens.spacing["3"] }, exists: { gap: tokens.spacing["2"] } });
