import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectPortalContainer, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { TextLink } from "@core/app/components/ui/text-link";
import type { BuyerDocumentType } from "@core/src/features/invoicing/domain/sale-document";
import type { BuyerIssue } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { VoucherOptions } from "@core/src/features/invoicing/application/voucher-check";
import { offeredKinds, type BusinessFields, type ConsumerFields, type VoucherKind } from "@core/src/features/in-store-sales/presentation/voucher-state";

const documentTypes = ["national_id", "foreign_id", "passport"] as const satisfies readonly BuyerDocumentType[];

export type VoucherFieldsProps = Readonly<{
  /** `null` while the options could not be read. */
  options: VoucherOptions | null;
  kind: VoucherKind;
  consumer: ConsumerFields;
  business: BusinessFields;
  issues: readonly BuyerIssue[];
  disabled: boolean;
  canConfigure: boolean;
  invoicingHref: string;
  onKind: (kind: VoucherKind) => void;
  onConsumer: (fields: ConsumerFields) => void;
  onBusiness: (fields: BusinessFields) => void;
  onRetry: () => void;
}>;

/** «Comprobante» of **Cobrar**: what the business can issue, and only the fields the choice needs. */
export function VoucherFields({ options, kind, consumer, business, issues, disabled, canConfigure, invoicingHref, onKind, onConsumer, onBusiness, onRetry }: VoucherFieldsProps) {
  const { t } = useTranslation();
  // The dialog traps outside clicks, so the lists open inside it.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  if (options === null) return <div className="grid justify-items-start gap-2">
    <p role="alert">{t("inStoreSale.voucher.failed")}</p>
    <Button type="button" variant="outline" onClick={onRetry}>{t("inStoreSale.voucher.retry")}</Button>
  </div>;
  if (options === "unavailable") return null;

  const errorOf = (field: BuyerIssue["field"]) => {
    const issue = issues.find((item) => item.field === field);
    if (!issue) return null;
    if (issue.rule !== "format") return t(`inStoreSale.voucher.errors.${issue.rule}`);
    if (field === "documentNumber") return t(`inStoreSale.voucher.errors.${consumer.documentType === "national_id" ? "nationalId" : "otherDocument"}`);
    return t(`inStoreSale.voucher.errors.${field === "taxId" ? "taxId" : "tooLong"}`);
  };
  const field = (name: BuyerIssue["field"], label: string, control: (props: { id: string; invalid: boolean }) => ReactNode) => {
    const error = errorOf(name);
    const id = `in-store-voucher-${name}`;
    return <Field invalid={error !== null}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {control({ id, invalid: error !== null })}
      {error && <FieldError>{error}</FieldError>}
    </Field>;
  };
  const text = (name: Exclude<BuyerIssue["field"], "documentType">, label: string, value: string, change: (value: string) => void) =>
    field(name, label, ({ id, invalid }) => <Input id={id} name={name} autoComplete="off" value={value} disabled={disabled} aria-invalid={invalid || undefined}
      onChange={(event) => change(event.target.value)} />);
  const kinds = offeredKinds(options).map((value) => ({ value, label: t(`inStoreSale.voucher.kinds.${value}`) }));
  const types = documentTypes.map((value) => ({ value, label: t(`inStoreSale.voucher.documentTypes.${value}`) }));

  return <div ref={setContainer} className="flex flex-col gap-3">
    <SelectPortalContainer.Provider value={container}>
      <Field>
        <FieldLabel>{t("inStoreSale.voucher.label")}</FieldLabel>
        <Select items={kinds} value={kind} disabled={disabled} onValueChange={(value) => { if (value) onKind(value as VoucherKind); }}>
          <SelectTrigger className="w-full" aria-label={t("inStoreSale.voucher.label")}><SelectValue /></SelectTrigger>
          <SelectContent>{kinds.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
        </Select>
      </Field>
      {options === "sales_note_only" && <Alert><AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span>{t("inStoreSale.voucher.incomplete")}</span>
        {canConfigure ? <TextLink href={invoicingHref} target="_blank" rel="noopener noreferrer">{t("inStoreSale.voucher.configure")}</TextLink>
          : <span>{t("inStoreSale.methods.askAdmin")}</span>}
      </AlertDescription></Alert>}
      {kind === "consumer" && <>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-2">
          {field("documentType", t("inStoreSale.voucher.documentType"), ({ id }) =>
            <Select items={types} value={consumer.documentType} disabled={disabled} onValueChange={(value) => { if (value) onConsumer({ ...consumer, documentType: String(value) }); }}>
              <SelectTrigger id={id} className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent>{types.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>)}
          {text("documentNumber", t("inStoreSale.voucher.documentNumber"), consumer.documentNumber, (documentNumber) => onConsumer({ ...consumer, documentNumber }))}
        </div>
        {text("name", t("inStoreSale.voucher.name"), consumer.name, (name) => onConsumer({ ...consumer, name }))}
      </>}
      {kind === "business" && <>
        {text("taxId", t("inStoreSale.voucher.taxId"), business.taxId, (taxId) => onBusiness({ ...business, taxId }))}
        {text("legalName", t("inStoreSale.voucher.legalName"), business.legalName, (legalName) => onBusiness({ ...business, legalName }))}
        {text("address", t("inStoreSale.voucher.address"), business.address, (address) => onBusiness({ ...business, address }))}
      </>}
    </SelectPortalContainer.Provider>
  </div>;
}
