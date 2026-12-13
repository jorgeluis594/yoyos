import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderCustomerInputJson } from "@shared/contracts/orders";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import type { OrderCustomerInput } from "@core/src/features/orders/domain/order-customer";
import { parseCustomerDocument, type CustomerId } from "@core/src/features/customers/domain/customer";

/** The JSON a seller or the installed app posts becomes the domain's customer: a picked one when it carries `customerId`, otherwise a typed one (`{ name, phone }` has no document). */
export function toOrderCustomerInput(json: OrderCustomerInputJson): Result<OrderCustomerInput, Readonly<{ code: "INVALID_ORDER"; message: string }>> {
  const name = json.name.trim() as BuyerName;
  const phone = json.phone as PhoneNumber;
  if ("customerId" in json) return ok({ kind: "picked", customerId: json.customerId as CustomerId, name, phone });
  if (!json.document) return ok({ kind: "typed", name, phone, document: null });
  const document = parseCustomerDocument(json.document);
  return document.success ? ok({ kind: "typed", name, phone, document: document.data }) : err({ code: "INVALID_ORDER", message: "Invalid customer document" });
}
