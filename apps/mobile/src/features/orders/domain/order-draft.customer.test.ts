import { addDraftItem, customerInputOf, draftCustomerOf, emptyOrderDraft, prepareOrder, type DraftCustomer } from "@mobile/features/orders/domain/order-draft";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const item = { variantId: id(2), productName: "Sample", variantAttributes: {}, sku: null, shownUnitPrice: { amount: 10, currency: "PEN" as const }, shownStock: 3, quantity: 1 };
const withCustomer = (customer: DraftCustomer) => {
  const drafted = addDraftItem(emptyOrderDraft(), item, () => id(3));
  if (!drafted.success) throw new Error("Invalid cart");
  return prepareOrder({ ...drafted.data, customer });
};

test("a picked customer is submitted by id with the order's copy, and a new one with its document", () => {
  const picked = withCustomer({ kind: "picked", customerId: id(9), name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id", number: "45678912" }, lastBilling: null });
  expect(picked).toMatchObject({ success: true, data: { request: { customer: { customerId: id(9), name: "Carla Ríos", phone: "+51977909427" } } } });
  const typed = withCustomer({ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null });
  expect(typed).toMatchObject({ success: true, data: { request: { customer: { name: "Rosa Díaz", phone: "+51999888777" } } } });
  expect(customerInputOf({ kind: "new", name: "Rosa", phone: "+51999888777", document: null })).not.toHaveProperty("document");
});

test("a saved request goes back to a draft customer", () => {
  expect(draftCustomerOf({ name: "Rosa Díaz", phone: "+51999888777" })).toEqual({ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null });
  expect(draftCustomerOf({ customerId: id(9), name: "Carla", phone: "+51977909427" })).toMatchObject({ kind: "picked", customerId: id(9) });
});
