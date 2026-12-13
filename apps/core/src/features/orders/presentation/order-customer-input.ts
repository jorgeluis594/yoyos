import type { OrderCustomerInputJson } from "@shared/contracts/orders";
import type { BuyerName, PhoneNumber } from "@core/src/features/orders/domain/checkout";
import type { OrderCustomerInput } from "@core/src/features/orders/domain/order-customer";
import type { CustomerDocument, CustomerId } from "@core/src/features/customers/domain/customer";

/** The JSON a seller or the installed app posts becomes the domain's customer: a picked one when it carries `customerId`, otherwise a typed one (`{ name, phone }` has no document). The contract already normalized and checked the document, so it is only branded here. */
export function toOrderCustomerInput(json: OrderCustomerInputJson): OrderCustomerInput {
  const name = json.name.trim() as BuyerName;
  const phone = json.phone as PhoneNumber;
  if ("customerId" in json) return { kind: "picked", customerId: json.customerId as CustomerId, name, phone };
  return { kind: "typed", name, phone, document: (json.document ?? null) as CustomerDocument | null };
}
