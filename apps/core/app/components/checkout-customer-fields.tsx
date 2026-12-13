import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { customerDocumentTypes, type CustomerDocumentTypeJson } from "@shared/customer-identity";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";

/**
 * «Documento (opcional)» as one field: its label above a row with the type (DNI by default) and the number, the same row as «Celular»'s
 * country and number, then the reason it is asked.
 */
export function CheckoutDocumentField({ type, number, numberError }: Readonly<{
  type: Readonly<{ name: string; value: CustomerDocumentTypeJson; onChange: (type: CustomerDocumentTypeJson) => void; onBlur: () => void }>;
  number: ComponentProps<typeof Input>; numberError?: string;
}>) {
  const { t } = useTranslation();
  // The closed trigger shows the short name, so the type takes the width of «Celular»'s country; the list shows the full names.
  const items = customerDocumentTypes.map((kind) => ({ value: kind, label: t(`checkoutCustomer.documentTypesShort.${kind}`) }));
  const describedBy = [numberError ? "document-error" : null, "document-hint"].filter(Boolean).join(" ");
  // The store theme pads its fields: the padding goes on a wrapper, since a fieldset would draw its legend above its own padding.
  return <div data-store-part="field" className="min-w-0"><FieldSet className="gap-2">
    <FieldLegend id="document-title" variant="label" className="mb-2">{t("checkoutCustomer.documentTitle")}</FieldLegend>
    <div className="flex min-w-0 gap-2">
      <Select name={type.name} items={items} value={type.value} onValueChange={(value) => { if (value) type.onChange(value as CustomerDocumentTypeJson); }}>
        <SelectTrigger id="buyer-document-type" aria-label={t("checkoutCustomer.documentType")} className="w-[8.5rem] shrink-0" onBlur={type.onBlur}><SelectValue /></SelectTrigger>
        <SelectContent className="w-max max-w-[calc(100vw-2rem)]">{customerDocumentTypes.map((kind) => <SelectItem key={kind} value={kind}>{t(`checkoutCustomer.documentTypes.${kind}`)}</SelectItem>)}</SelectContent>
      </Select>
      <Input {...number} id="buyer-document-number" className="min-w-0 flex-1" autoComplete="off" inputMode="text" aria-label={t("checkoutCustomer.documentNumber")}
        aria-invalid={Boolean(numberError)} aria-describedby={describedBy} />
    </div>
    {numberError && <FieldError id="document-error">{numberError}</FieldError>}
    <FieldDescription id="document-hint">{t("checkoutCustomer.documentHint")}</FieldDescription>
  </FieldSet></div>;
}

/**
 * «Buscando tus datos…» for screen readers while the document or the phone looks the buyer up. It is always in the page, so the text is
 * announced politely, and it takes no room: on screen the fields simply fill in.
 */
export function CheckoutLookupStatus({ searching }: Readonly<{ searching: boolean }>) {
  const { t } = useTranslation();
  return <p id="buyer-lookup-status" role="status" aria-live="polite" className="sr-only">{searching ? t("checkoutCustomer.searching") : null}</p>;
}

/**
 * «Necesito factura» and, once checked, «RUC», «Razón social» and «Dirección fiscal (opcional)». They are in the server render only when the
 * seller's billing already asks for them, so the page never jumps when it hydrates.
 */
export function CheckoutInvoiceFields({ needed, onNeededChange, taxId, taxIdError, businessName, businessNameError, address }: Readonly<{
  needed: boolean; onNeededChange: (needed: boolean) => void;
  taxId: ComponentProps<typeof Input>; taxIdError?: string; businessName: ComponentProps<typeof Input>; businessNameError?: string; address: ComponentProps<typeof Input>;
}>) {
  const { t } = useTranslation();
  return <>
    {/*
      * A one-line checkbox takes one line in the form's rhythm, like a field's label: its touch-sized tap area is the label's padding, which
      * reaches into the gaps around it instead of pushing the fields apart.
      */}
    <Field data-store-part="field" orientation="horizontal" className="min-h-0!"><Checkbox id="need-invoice" name="needInvoice" className="self-center" checked={needed} onCheckedChange={(checked) => onNeededChange(checked === true)} />
      <FieldLabel htmlFor="need-invoice" className="-my-3 py-3">{t("checkoutCustomer.needInvoice")}</FieldLabel></Field>
    {needed && <>
      <Field data-store-part="field" data-invalid={Boolean(taxIdError)}><FieldLabel htmlFor="invoice-tax-id">{t("checkoutCustomer.taxId")}</FieldLabel>
        <Input {...taxId} id="invoice-tax-id" autoComplete="off" inputMode="numeric" aria-invalid={Boolean(taxIdError)} aria-describedby={taxIdError ? "tax-id-error" : undefined} />
        {taxIdError && <FieldError id="tax-id-error">{taxIdError}</FieldError>}</Field>
      <Field data-store-part="field" data-invalid={Boolean(businessNameError)}><FieldLabel htmlFor="invoice-name">{t("checkoutCustomer.businessName")}</FieldLabel>
        <Input {...businessName} id="invoice-name" autoComplete="organization" aria-invalid={Boolean(businessNameError)} aria-describedby={businessNameError ? "invoice-name-error" : undefined} />
        {businessNameError && <FieldError id="invoice-name-error">{businessNameError}</FieldError>}</Field>
      <Field data-store-part="field"><FieldLabel htmlFor="invoice-address">{t("checkoutCustomer.fiscalAddress")}</FieldLabel>
        <Input {...address} id="invoice-address" autoComplete="street-address" /></Field>
    </>}
  </>;
}
