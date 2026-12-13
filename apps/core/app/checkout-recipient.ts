import { z } from "zod";
import { internationalPhonePattern, savedPhoneForForm } from "@shared/phone";
import { checkoutBuyerSchema } from "@shared/contracts/order-checkout";
import { billingDocumentNumberValid, maxBillingName } from "@shared/orders-billing";
import { customerDocumentTypes, normalizeDocumentNumber } from "@shared/customer-identity";

type Person = Readonly<{ name: string | null; phone: string | null }>;

/** Whether a saved delivery opens with «Otra persona recibe el pedido» checked: its recipient is not the buyer. */
export function otherPersonReceives(recipient: Readonly<{ name: string; phone: string }> | null | undefined, buyer: Person | null): boolean {
  if (!recipient) return false;
  return recipient.name.trim() !== (buyer?.name ?? "").trim() || savedPhoneForForm(recipient.phone) !== savedPhoneForForm(buyer?.phone ?? "");
}

/** The buyer form: the buyer's data plus, when someone else receives, who receives; all its errors come out of one validation. */
export const checkoutFormSchema = checkoutBuyerSchema.omit({ document: true }).extend({ otherRecipient: z.boolean(), recipientName: z.string(), recipientPhone: z.string(),
  documentType: z.enum(customerDocumentTypes), documentNumber: z.string(), needInvoice: z.boolean(), taxId: z.string(), invoiceName: z.string(), invoiceAddress: z.string() })
  .superRefine((form, context) => {
    const document = normalizeDocumentNumber(form.documentNumber);
    if (document !== "" && !billingDocumentNumberValid(form.documentType, document)) context.addIssue({ code: "custom", path: ["documentNumber"], message: "document" });
    if (form.needInvoice) {
      if (!billingDocumentNumberValid("tax_id", normalizeDocumentNumber(form.taxId))) context.addIssue({ code: "custom", path: ["taxId"], message: "taxId" });
      const razon = form.invoiceName.trim();
      if (razon === "" || razon.length > maxBillingName) context.addIssue({ code: "custom", path: ["invoiceName"], message: "invoiceName" });
    }
    if (!form.otherRecipient) return;
    if (!form.recipientName.trim()) context.addIssue({ code: "custom", path: ["recipientName"], message: "name" });
    if (!internationalPhonePattern.test(form.recipientPhone.trim())) context.addIssue({ code: "custom", path: ["recipientPhone"], message: "phone" });
  });
export type CheckoutForm = z.infer<typeof checkoutFormSchema>;
