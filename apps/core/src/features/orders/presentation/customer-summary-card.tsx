import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { BillingDocumentType } from "@shared/orders-billing";
import { Button } from "@core/app/components/ui/button";
import { WhatsAppMark } from "@core/app/components/order-buyer-label";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { DescriptionDetails, DescriptionItem, DescriptionList, DescriptionTerm } from "@core/app/components/ui/description-list";
import { TextLink } from "@core/app/components/ui/text-link";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";

type Billing = Readonly<{ documentType: BillingDocumentType; number: string; name: string }>;

type Props = Readonly<{
  whatsapp: boolean;
  /** **Editar** opens the card's dialog; `null` hides it (a cancelled order). */
  onEdit: ((opener: HTMLButtonElement) => void) | null;
  /** The id and description of **Editar**, which a mark of «Nueva venta» points at. */
  editId?: string;
  editDescribedBy?: string;
  name: string;
  phone: string | null;
  /** Muted lines under the phone: «Nuevo cliente», the document, the current customer data. */
  details?: ReactNode;
  billing: Billing | null;
  /** **Agregar facturación** when there is no billing; without it the row shows only with billing. */
  onAddBilling?: (opener: HTMLButtonElement) => void;
  /** **Ver cliente**: the customer's page, shown next to **Editar**. */
  view?: Readonly<{ href: string; label: string }> | null;
  /** Notes and alerts above the customer. */
  notices?: ReactNode;
  /** The dialog, the toast and the marks: rendered after the card's content. */
  children?: ReactNode;
}>;

/** «Cliente» as a saved order and «Nueva venta» show it: who buys, their phone and billing data, and **Editar**. */
export function CustomerSummaryCard({ whatsapp, onEdit, editId, editDescribedBy, name, phone, details, billing, onAddBilling, notices, view, children }: Props) {
  const { t } = useTranslation();
  return <Card id="order-customer" role="region" aria-labelledby="order-customer-title" className="min-w-0">
    <CardHeader className="flex-row flex-wrap items-center gap-2">
      <CardTitle id="order-customer-title" className="mr-auto flex items-center gap-2">{whatsapp && <WhatsAppMark />}{t("orderSaved.customer.title")}</CardTitle>
      {view && <Button asChild variant="link" size="inline"><Link to={view.href} aria-label={view.label}>{t("orderSaved.customer.view")}</Link></Button>}
      {onEdit && <Button id={editId} type="button" variant="link" size="inline" aria-label={t("orderSaved.customer.editTitle")} aria-describedby={editDescribedBy}
        onClick={event => onEdit(event.currentTarget)}>{t("orderSaved.customer.edit")}</Button>}
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      {notices}
      <div className="grid gap-0.5 text-sm" data-testid="order-customer">
        <p className="break-words">{name}</p>
        {phone && <TextLink href={`tel:${phone}`} className="w-fit font-normal">{spacedPhone(phone)}</TextLink>}
        {details}
      </div>
      {(billing || onAddBilling) && <DescriptionList className="border-t pt-3.5">
        <DescriptionItem className="gap-y-1">
          <DescriptionTerm className="shrink-0">{t("orderSaved.customer.billing")}</DescriptionTerm>
          <DescriptionDetails>{billing ? <>{t(`orderSaved.customer.documents.${billing.documentType}`)} {billing.number}
            <span className="block text-muted-foreground">{billing.name}</span></>
            : onAddBilling && <Button type="button" variant="link" size="inline" onClick={event => onAddBilling(event.currentTarget)}>{t("orderSaved.customer.addBilling")}</Button>}</DescriptionDetails>
        </DescriptionItem>
      </DescriptionList>}
    </CardContent>
    {children}
  </Card>;
}
