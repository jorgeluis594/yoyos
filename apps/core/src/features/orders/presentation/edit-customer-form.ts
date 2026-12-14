import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { newOrderCustomerSchema } from "@shared/contracts/orders";
import type { CustomerDocumentJson } from "@shared/contracts/customers";
import { checkOrderBilling, type BillingDocumentType, type OrderBilling } from "@shared/orders-billing";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** What **Editar cliente** holds while the seller types. */
export type CustomerForm = Readonly<{ name: string; phone: string; documentType: BillingDocumentType; number: string; billingName: string; address: string }>;
export type CustomerFormField = "name" | "phone" | "number" | "billingName" | "address";
/** Why a field is refused; the dialog turns it into its message. */
export type CustomerFormIssue = "incomplete" | "incompleteRequired" | "invalidName" | "invalidPhone" | "required" | "format" | "tooLong";
export type CustomerFormIssues = Readonly<Partial<Record<CustomerFormField, CustomerFormIssue>>>;
export type CustomerFormError = Readonly<{ code: "INVALID_CUSTOMER"; message: string; issues: CustomerFormIssues }>;
/** What **Guardar** sends: the customer (`null` removes it) and the billing data (`null` clears it). */
export type CheckedCustomer = Readonly<{ customer: { name: string; phone: string } | null; billing: OrderBilling | null }>;

/** The form opens with the order's customer and billing data. */
export function customerFormOf(order: Pick<OrderAggregateResponse, "buyer" | "billing">): CustomerForm {
  const billing = order.billing ?? null;
  return { name: order.buyer?.name ?? "", phone: order.buyer?.phone ?? "", documentType: billing?.documentType ?? "national_id",
    number: billing?.number ?? "", billingName: billing?.name ?? "", address: billing?.address ?? "" };
}

/** Today's customer rules (both or neither; a buyer-confirmed order keeps one) and the billing rule core applies. */
export function checkCustomerForm(form: CustomerForm, required: boolean): Result<CheckedCustomer, CustomerFormError> {
  const issues: Partial<Record<CustomerFormField, CustomerFormIssue>> = {};
  const [name, phone] = [form.name.trim(), form.phone.trim()];
  let customer: CheckedCustomer["customer"] = null;
  if (name === "" && phone === "") { if (required) issues.name = "incompleteRequired"; }
  else if (name === "" || phone === "") issues[name === "" ? "name" : "phone"] = required ? "incompleteRequired" : "incomplete";
  else {
    const parsed = newOrderCustomerSchema.safeParse({ name, phone });
    if (parsed.success) customer = { name, phone };
    else for (const issue of parsed.error.issues) issues[issue.path[0] === "name" ? "name" : "phone"] = issue.path[0] === "name" ? "invalidName" : "invalidPhone";
  }
  const billing = checkOrderBilling({ documentType: form.documentType, number: form.number, name: form.billingName, address: form.address });
  if (!billing.success) for (const issue of billing.error.issues) {
    const field = issue.field === "name" ? "billingName" : issue.field;
    issues[field] = issue.rule === "required" ? "required" : issue.field === "number" ? "format" : "tooLong";
  }
  return Object.keys(issues).length > 0 || !billing.success ? err({ code: "INVALID_CUSTOMER" as const, message: "Invalid customer form", issues }) : ok({ customer, billing: billing.data });
}

/** The re-read order holds what was sent: the in-doubt check closes the dialog only then. */
export function holdsCustomer(order: Pick<OrderAggregateResponse, "buyer" | "billing">, sent: CheckedCustomer): boolean {
  const buyer = order.buyer && (order.buyer.name || order.buyer.phone) ? { name: order.buyer.name ?? "", phone: order.buyer.phone ?? "" } : null;
  const sameCustomer = sent.customer === null ? buyer === null : buyer !== null && buyer.name === sent.customer.name && buyer.phone === sent.customer.phone;
  return sameCustomer && JSON.stringify(order.billing ?? null) === JSON.stringify(sent.billing);
}

/** «Pago favorito» while the seller edits: the choice, and the customer's own value it started from. Only a changed choice is sent. */
export type FavoriteChoice = Readonly<{ value: string | null; from: string | null }>;
export const favoriteChoiceOf = (from: string | null): FavoriteChoice => ({ value: from, from });

/** What **Guardar** sends as `favoritePaymentMethodId`: nothing for an unchanged choice or a form without customer, since it belongs to the customer. */
export function favoriteToSend(choice: FavoriteChoice, hasCustomer: boolean): string | null | undefined {
  return hasCustomer && choice.value !== choice.from ? choice.value : undefined;
}

/** Who the order will belong to after **Guardar**: the same customer corrected, a picked one (or **Cambiar a …**), or the one **Nuevo cliente** creates. */
export type CustomerLink =
  | Readonly<{ kind: "current" }>
  | Readonly<{ kind: "existing"; customerId: string; name: string }>
  | Readonly<{ kind: "new"; name: string; document: CustomerDocumentJson | null }>;
export type EditTarget = Readonly<{ kind: "existing"; customerId: string }> | Readonly<{ kind: "new"; document: CustomerDocumentJson | null }>;

/** Picking replaces «Nombre» and «Celular» with the customer's; the customer's last billing data fill «Datos de facturación» only while the form has none. */
export function customerFormAfterPick(form: CustomerForm, picked: Readonly<{ name: string; phone: string; lastBilling: OrderBilling | null }>): CustomerForm {
  const next = { ...form, name: picked.name, phone: picked.phone };
  const hasBilling = form.number.trim() !== "" || form.billingName.trim() !== "";
  if (hasBilling || !picked.lastBilling) return next;
  const { documentType, number, name, address } = picked.lastBilling;
  return { ...next, documentType, number, billingName: name, address: address ?? "" };
}

/** What the edit sends as `target`; a form without customer removes it, so it sends none. */
export function editTargetOf(link: CustomerLink, hasCustomer: boolean): EditTarget | undefined {
  if (!hasCustomer || link.kind === "current") return undefined;
  return link.kind === "existing" ? { kind: "existing", customerId: link.customerId } : { kind: "new", document: link.document };
}

/** The in-doubt check: the order's customer now (`after`) is the target, or for Nuevo cliente a customer other than the one before the save. */
export function holdsTarget(link: CustomerLink, before: string | null, after: string | null): boolean {
  if (link.kind === "current") return true;
  if (link.kind === "existing") return after === link.customerId;
  return after !== null && after !== before;
}
