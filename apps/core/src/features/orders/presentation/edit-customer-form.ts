import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { newOrderCustomerSchema } from "@shared/contracts/orders";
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
