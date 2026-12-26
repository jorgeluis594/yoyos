import { useState } from "react";
import { Switch, View, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Field, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { PhoneField } from "@mobile/components/phone-field";
import { internationalPhonePattern, savedPhoneForForm } from "@shared/phone";
import { documentTypeLabel, type Language } from "@mobile/features/orders/presentation/order-labels";
import type { DeliveryErrors, DocumentChoice, OrderDeliveryFormValues } from "@mobile/features/orders/presentation/order-delivery-form";

/** Home and agency shipments need an international recipient phone; store pickup keeps its free-form recipient. */
export const recipientPhoneInvalid = (value: Readonly<{ method: OrderDeliveryFormValues["method"]; phone: string }>) =>
  (value.method === "home" || value.method === "agency") && !!value.phone && !internationalPhonePattern.test(value.phone);

export type DeliveryCustomer = Readonly<{ name: string; phone: string }>;

/** «Recibe»: the order's customer or another person, with the identity document an agency asks for. */
export function DeliveryFields({ values, onChange, method, customer, errors, busy, language, internationalPhone }: {
  values: OrderDeliveryFormValues; onChange: (values: OrderDeliveryFormValues) => void; method: OrderDeliveryFormValues["method"];
  customer: DeliveryCustomer | null; errors: DeliveryErrors; busy: boolean; language: Language;
  /** A new sale asks home and agency phones with their country. */
  internationalPhone: boolean;
}) {
  const { t } = useTranslation();
  const [phoneLeft, setPhoneLeft] = useState(false);
  const { name, phone, documentType, document } = values;
  const copy = customer ? { name: customer.name, phone: internationalPhone && method !== "store" ? savedPhoneForForm(customer.phone) : customer.phone } : null;
  const same = !!copy && name === copy.name && phone === copy.phone;
  const [mirroring, setMirroring] = useState(true);
  const error = (key: keyof DeliveryErrors) => errors[key] ? <FieldError>{t(errors[key])}</FieldError> : null;
  return <FieldGroup>
    <ThemedText type="subtitle" accessibilityRole="header">{t("deliveryForm.receives")}</ThemedText>
    {copy ? <View style={styles.same}>
      <ThemedText style={styles.flex}>{t("deliveryForm.sameAsCustomer")}</ThemedText>
      <Switch accessibilityLabel={t("deliveryForm.sameAsCustomer")} value={mirroring && same} disabled={busy}
        onValueChange={next => { setMirroring(next); if (next) onChange({ ...values, ...copy }); }} />
    </View> : null}
    <Field required disabled={busy} invalid={!!errors.name}><FieldLabel>{t("deliveryRecipientName")}</FieldLabel>
      <Input value={name} onChangeText={next => { setMirroring(false); onChange({ ...values, name: next }); }} autoCapitalize="words" maxLength={120} accessibilityLabel={t("deliveryRecipientName")} />{error("name")}</Field>
    {internationalPhone && method && method !== "store"
      ? <PhoneField testID="delivery-recipient-phone" label={t("deliveryRecipientPhone")} value={phone} required disabled={busy}
        invalid={!!errors.phone || (phoneLeft && recipientPhoneInvalid({ method, phone }))} onBlur={() => setPhoneLeft(true)}
        onChange={next => { setMirroring(false); onChange({ ...values, phone: next }); }} />
      : <Field required disabled={busy} invalid={!!errors.phone}><FieldLabel>{t("deliveryRecipientPhone")}</FieldLabel>
        <Input value={phone} onChangeText={next => { setMirroring(false); onChange({ ...values, phone: next }); }} keyboardType="phone-pad" accessibilityLabel={t("deliveryRecipientPhone")} />{error("phone")}</Field>}
    <Field required={method === "agency"} disabled={busy} invalid={!!errors.documentType}><FieldLabel>{t("deliveryDocumentType")}</FieldLabel>
      <OptionSelector testID="delivery-document-type" value={method === "agency" && documentType === "absent" ? null : documentType}
        onValueChange={next => onChange({ ...values, documentType: (next ?? "absent") as DocumentChoice })}
        options={[...(method === "agency" ? [] : [{ value: "absent", label: t("deliveryNoDocument") }]), ...(["national_id", "passport", "foreign_id"] as const).map(value => ({ value, label: documentTypeLabel(value, language) }))]} />{error("documentType")}</Field>
    {documentType !== "absent" ? <Field required disabled={busy} invalid={!!errors.document}><FieldLabel>{t("deliveryDocument")}</FieldLabel>
      <Input value={document} onChangeText={next => onChange({ ...values, document: next })} accessibilityLabel={t("deliveryDocument")} />{error("document")}</Field> : null}
  </FieldGroup>;
}

const styles = StyleSheet.create({ same: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }, flex: { flex: 1 } });
