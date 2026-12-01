/** The seller behind a request, built by presentation from the session. */
export type SellerAccess = Readonly<{ companyId: string; userId: string; country: string }>;
export type InvoicingUnavailable = Readonly<{ code: "INVOICING_UNAVAILABLE"; message: string }>;
export type PersistenceUnavailable = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export const invoicingUnavailable = (): InvoicingUnavailable => ({ code: "INVOICING_UNAVAILABLE", message: "Electronic invoicing is not available for this company" });
