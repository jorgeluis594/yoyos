// Browser-only composition of the customer picker: what other features' screens may import. It imports no server code.
export { CustomerForm, type CustomerFormValue, type CustomerFormDraft } from "@core/src/features/customers/presentation/customer-form";
export { CustomerSearch, closesOwnPopup } from "@core/src/features/customers/presentation/customer-search";
export { useCustomerSearch } from "@core/src/features/customers/presentation/use-customer-search";
export { fetchCustomerSearch } from "@core/src/features/customers/presentation/customer-client";
export { billingText, documentText } from "@core/src/features/customers/presentation/customer-text";
