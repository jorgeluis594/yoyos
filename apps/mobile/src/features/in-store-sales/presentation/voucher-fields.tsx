import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { VoucherIssue } from "@shared/in-store-sale";
import { offeredKinds, type VoucherKind } from "@shared/in-store-voucher";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { useTheme } from "@mobile/hooks/use-theme";
import { useCan } from "@mobile/features/users/ui-composition";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import tokens from "../../../../../../docs/design-tokens.json";

const documentTypes = ["national_id", "foreign_id", "passport"] as const;

/** «Comprobante» of **Cobrar**: what the business can issue, and only the fields the choice needs. */
export function VoucherFields({ disabled }: Readonly<{ disabled: boolean }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const canConfigure = useCan("settings.manage");
  const { voucherOptions: options, vouchersFailed, reloadOptions, checkout } = useInStoreSale();
  const { voucherKind: kind, consumer, business, issues } = checkout;

  if (vouchersFailed) return <View style={styles.block}>
    <ThemedText accessibilityRole="alert">{t("inStoreSale.voucher.failed")}</ThemedText>
    <Button variant="outline" onPress={reloadOptions}>{t("retry")}</Button>
  </View>;
  if (options === null || options === "unavailable") return null;

  const errorOf = (field: VoucherIssue["field"]) => {
    const issue = issues.find((item) => item.field === field);
    if (!issue) return null;
    if (issue.rule !== "format") return t(`inStoreSale.voucher.errors.${issue.rule}`);
    if (field === "documentNumber") return t(`inStoreSale.voucher.errors.${consumer.documentType === "national_id" ? "nationalId" : "otherDocument"}`);
    return t(`inStoreSale.voucher.errors.${field === "taxId" ? "taxId" : "tooLong"}`);
  };
  const text = (name: VoucherIssue["field"], value: string, change: (value: string) => void, numeric = false) => {
    const error = errorOf(name);
    return <Field invalid={error !== null} disabled={disabled}>
      <FieldLabel>{t(`inStoreSale.voucher.${name}`)}</FieldLabel>
      <Input value={value} onChangeText={change} autoCorrect={false} keyboardType={numeric ? "number-pad" : "default"} />
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>;
  };

  return <View style={styles.block}>
    <ThemedText type="smallBold" accessibilityRole="header">{t("inStoreSale.voucher.label")}</ThemedText>
    <ChipGroup accessibilityLabel={t("inStoreSale.voucher.label")} disabled={disabled} value={kind} onValueChange={(value) => checkout.chooseVoucher(value as VoucherKind)}
      options={offeredKinds(options).map((value) => ({ value, label: t(`inStoreSale.voucher.kinds.${value}`) }))} />
    {options === "sales_note_only" ? <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
      <ThemedText type="small">{t(canConfigure ? "inStoreSale.voucher.completeData" : "inStoreSale.voucher.askData")}</ThemedText>
    </View> : null}
    {kind === "consumer" ? <>
      <Field disabled={disabled} invalid={errorOf("documentType") !== null}>
        <FieldLabel>{t("inStoreSale.voucher.documentType")}</FieldLabel>
        <OptionSelector fullWidth allowEmpty={false} value={consumer.documentType} onValueChange={(documentType) => { if (documentType) checkout.setConsumer({ ...consumer, documentType }); }}
          options={documentTypes.map((value) => ({ value, label: t(`inStoreSale.voucher.documentTypes.${value}`) }))} />
      </Field>
      {text("documentNumber", consumer.documentNumber, (documentNumber) => checkout.setConsumer({ ...consumer, documentNumber }), consumer.documentType === "national_id")}
      {text("name", consumer.name, (name) => checkout.setConsumer({ ...consumer, name }))}
    </> : null}
    {kind === "business" ? <>
      {text("taxId", business.taxId, (taxId) => checkout.setBusiness({ ...business, taxId }), true)}
      {text("legalName", business.legalName, (legalName) => checkout.setBusiness({ ...business, legalName }))}
      {text("address", business.address, (address) => checkout.setBusiness({ ...business, address }))}
    </> : null}
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: tokens.spacing["3"] },
  notice: { padding: tokens.spacing["3"], borderRadius: tokens.radius.control },
});
