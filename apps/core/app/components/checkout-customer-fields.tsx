import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { customerDocumentTypes, type CustomerDocumentTypeJson } from "@shared/customer-identity";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldDescription, FieldError, FieldLabel, controlClass } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { useClientReady } from "@core/app/use-client-ready";

/**
 * «Documento (opcional)»: the type (DNI by default), the number and the reason it is asked. The status line under it is always in the page,
 * so a screen reader announces «Buscando tus datos…» as the lookup starts.
 */
export function CheckoutDocumentField({ type, number, numberError, searching }: Readonly<{
  type: Readonly<{ name: string; value: CustomerDocumentTypeJson; onChange: (type: CustomerDocumentTypeJson) => void; onBlur: () => void }>;
  number: ComponentProps<typeof Input>; numberError?: string; searching: boolean;
}>) {
  const { t } = useTranslation();
  const describedBy = [numberError ? "document-error" : null, "document-hint", "document-status"].filter(Boolean).join(" ");
  return <fieldset data-store-part="field-group" className="flex min-w-0 flex-col gap-2">
    <legend className="mb-1 text-sm font-medium">{t("checkoutCustomer.documentTitle")}</legend>
    <div className="flex flex-col gap-3 sm:flex-row">
      <Field data-store-part="field" className="sm:w-56"><FieldLabel htmlFor="buyer-document-type" className="sr-only">{t("checkoutCustomer.documentType")}</FieldLabel>
        <select id="buyer-document-type" name={type.name} data-slot="select" className={controlClass} value={type.value} onBlur={type.onBlur} onChange={(event) => type.onChange(event.target.value as CustomerDocumentTypeJson)}>
          {customerDocumentTypes.map((kind) => <option key={kind} value={kind}>{t(`checkoutCustomer.documentTypes.${kind}`)}</option>)}</select></Field>
      <Field data-store-part="field" data-invalid={Boolean(numberError)} className="flex-1"><FieldLabel htmlFor="buyer-document-number">{t("checkoutCustomer.documentNumber")}</FieldLabel>
        <Input {...number} id="buyer-document-number" autoComplete="off" inputMode="text" aria-invalid={Boolean(numberError)} aria-describedby={describedBy} />
        {numberError && <FieldError id="document-error">{numberError}</FieldError>}</Field>
    </div>
    <FieldDescription id="document-hint">{t("checkoutCustomer.documentHint")}</FieldDescription>
    <p id="document-status" role="status" aria-live="polite" className="min-h-0 text-sm text-muted-foreground">{searching ? t("checkoutCustomer.searching") : null}</p>
  </fieldset>;
}

/** The note under «Teléfono»: its region is always rendered, so showing the text is announced politely. */
export function CheckoutAutocompleteNote({ visible, searching }: Readonly<{ visible: boolean; searching: boolean }>) {
  const { t } = useTranslation();
  return <p id="buyer-lookup-note" role="status" aria-live="polite" className="-mt-2 text-sm text-muted-foreground">{searching ? t("checkoutCustomer.searching") : visible ? t("checkoutCustomer.filledNote") : null}</p>;
}

/**
 * «Necesito factura» and, once checked, «RUC», «Razón social» and «Dirección fiscal (opcional)». Without JavaScript the box cannot reveal them,
 * so they are always in the page until the page hydrates.
 */
export function CheckoutInvoiceFields({ needed, onNeededChange, taxId, taxIdError, businessName, businessNameError, address }: Readonly<{
  needed: boolean; onNeededChange: (needed: boolean) => void;
  taxId: ComponentProps<typeof Input>; taxIdError?: string; businessName: ComponentProps<typeof Input>; businessNameError?: string; address: ComponentProps<typeof Input>;
}>) {
  const { t } = useTranslation();
  const ready = useClientReady();
  return <>
    <Field data-store-part="field" orientation="horizontal"><Checkbox id="need-invoice" name="needInvoice" checked={needed} onCheckedChange={(checked) => onNeededChange(checked === true)} />
      <FieldLabel htmlFor="need-invoice">{t("checkoutCustomer.needInvoice")}</FieldLabel></Field>
    {(needed || !ready) && <>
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
