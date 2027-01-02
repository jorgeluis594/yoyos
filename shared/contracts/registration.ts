import { z } from "zod";
import { countries } from "@shared/country";

export const countrySchema = z.enum(countries);
export const companyDtoSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1),
  country: countrySchema,
}).readonly();

const accessUserFields = { id: z.string().min(1), name: z.string() };
export const currentAccessDtoSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("verification_required"),
    user: z.object({ ...accessUserFields, companyId: z.null() }).readonly(),
    company: z.null(),
  }),
  z.object({
    status: z.literal("company_required"),
    user: z.object({ ...accessUserFields, companyId: z.null() }).readonly(),
    company: z.null(),
  }),
  z.object({
    status: z.literal("ready"),
    user: z.object({ ...accessUserFields, companyId: z.uuid() }).readonly(),
    company: companyDtoSchema,
    // Lists of strings on purpose: a client ignores a value it does not know, so a new one does not break an installed app.
    permissions: z.array(z.string()),
    features: z.array(z.string()),
  }),
  z.object({
    status: z.literal("deactivated"),
    user: z.object({ ...accessUserFields, companyId: z.uuid() }).readonly(),
    company: companyDtoSchema,
  }),
]).refine(
  (value) => value.company === null || value.user.companyId === value.company.id,
  { message: "Company must match the user link", path: ["company", "id"] },
).readonly();

export const createCompanyRequestSchema = z.object({
  name: z.string(),
  country: countrySchema,
}).readonly();
export const createCompanyResponseSchema = z.object({ companyId: z.uuid() }).readonly();
export const apiErrorCodeSchema = z.enum([
  "UNAUTHENTICATED", "COMPANY_REQUIRED", "INVALID_COMPANY", "NOT_FOUND",
  "EMAIL_VERIFICATION_REQUIRED",
  "SERVICE_UNAVAILABLE", "INTERNAL_ERROR",
  "INVALID_IMAGE", "IMAGE_TOO_LARGE", "UNSUPPORTED_MEDIA_TYPE", "IMAGE_STORAGE_UNAVAILABLE",
  "NAME_TAKEN", "LIMIT_REACHED", "BRANCH_NOT_FOUND", "WAREHOUSE_NOT_FOUND", "PLACES_REQUIRED", "PLACE_NOT_FOUND", "BRANCH_NOT_ALLOWED", "BRANCH_REQUIRED",
  "INVALID_INPUT", "VALIDATION_ERROR", "DUPLICATE_SKU", "PRODUCT_ID_CONFLICT",
  "PRODUCT_NOT_FOUND", "IMAGE_NOT_FOUND", "PAYLOAD_TOO_LARGE",
  "PRODUCT_CHANGED", "ID_CONFLICT", "DUPLICATE_COMBINATION", "VARIANT_HAS_ORDERS", "VARIANT_HAS_STOCK", "LAST_VARIANT", "PRODUCT_WITHOUT_OPTIONS", "PAYMENT_EXCEEDS_BALANCE",
  "WAREHOUSE_NOT_ALLOWED", "WAREHOUSE_REQUIRED",
  "INVALID_ORDER", "CURRENCY_MISMATCH", "CUSTOMER_NOT_FOUND",
  "PAYMENT_METHOD_NOT_FOUND", "PAYMENT_METHOD_NAME_TAKEN", "PAYMENT_METHODS_LIMIT_REACHED", "PAYMENT_METHOD_ALREADY_EXISTS", "PAYMENT_METHOD_CHANGED", "PAYMENT_METHODS_CHANGED",
  "VARIANT_NOT_FOUND", "INSUFFICIENT_STOCK", "ORDER_ALREADY_EXISTS", "ORDER_NOT_FOUND",
  "INVALID_PAYMENT", "PAYMENT_CONFLICT", "PAYMENT_NOT_FOUND", "RECEIPT_NOT_FOUND", "INVALID_TRANSITION", "DELIVERY_LOCKED", "PAYMENT_REQUIRED",
  "STOCK_NOT_DEDUCTED", "ORDER_CANCELLED", "DELIVERY_UNAVAILABLE",
  "INVALID_DELIVERY_SETTINGS", "DELIVERY_SETTINGS_CONFLICT", "INVALID_DELIVERY_ZONE", "UNSUPPORTED_COUNTRY",
  "DELIVERY_METHOD_DISABLED", "CHECKOUT_UNAVAILABLE", "RATE_UNAVAILABLE", "TOTAL_CHANGED", "INVALID_DISTRICT", "INVALID_DELIVERY_RATE",
  "INVALID_CATALOG_SETTINGS", "INVALID_STORE_APPEARANCE", "INVALID_STORED_DATA", "NOTICE_NOT_FOUND", "NOTICE_NOT_SUPPORTED", "CUSTOMER_MESSAGE_NOT_FOUND",
  "INVALID_SUBDOMAIN", "SUBDOMAIN_RESERVED", "SUBDOMAIN_TAKEN", "SUBDOMAIN_REQUIRED", "RATE_LIMITED", "REPLY_CONNECTION_REQUIRED",
  "INVALID_PAYMENT_QR", "QR_CHECK_UNAVAILABLE",
  "WALLET_READER_UNAVAILABLE", "WALLET_PAYMENT_CONFLICT", "INVALID_WALLET_PAYMENT", "WALLET_PAYMENT_UNAVAILABLE",
  "FORMAT_NOT_AVAILABLE", "ORDERS_NOT_FOUND",
  "ACCESS_DEACTIVATED", "PERMISSION_DENIED", "FEATURE_OFF",
  "DISCOUNT_CHANGED",
  // The in-store sale, «Caja», the voucher of a sale and the ticket of an order.
  "INVALID_SALE", "PAYMENTS_DO_NOT_MATCH", "REGISTER_CLOSED", "SELLER_NOT_ACTIVE", "SELLER_NOT_IN_BRANCH", "PERSISTENCE_UNAVAILABLE",
  "PROFILE_INCOMPLETE", "TOKEN_REFUSED", "INVOICING_UNAVAILABLE", "INVOICING_MISCONFIGURED", "INVALID_BUYER", "INVALID_CUSTOMER",
  "DOCUMENT_ID_CONFLICT", "ORDER_CHANGED", "ORDER_HAS_SALES_NOTE", "ORDER_HAS_TAX_DOCUMENT", "NOTHING_TO_INVOICE", "TICKET_FAILED",
  "INVALID_REQUEST", "INVALID_AMOUNT", "INVALID_EXPENSE", "SHIFT_NOT_FOUND", "SHIFT_CLOSED", "SHIFT_ALREADY_OPEN", "SHIFT_ALREADY_CLOSED",
  "EXPECTED_CASH_CHANGED", "EXPENSE_NOT_FOUND", "EXPENSE_ID_CONFLICT",
  "INVITATION_UNAVAILABLE", "ALREADY_IN_COMPANY", "INVITATION_NOT_FOUND", "INVITATION_LIMIT_REACHED", "MEMBER_NOT_FOUND", "OWN_ACCESS", "LAST_ADMINISTRATOR",
]);
export const apiErrorResponseSchema = z.object({
  error: z.string(),
  code: apiErrorCodeSchema,
  issues: z.array(z.object({ field: z.string(), reason: z.string() }).loose()).optional(),
}).readonly();

export type CompanyDto = z.infer<typeof companyDtoSchema>;
export type CurrentAccessDto = z.infer<typeof currentAccessDtoSchema>;
export type CreateCompanyRequest = z.infer<typeof createCompanyRequestSchema>;
export type CreateCompanyResponse = z.infer<typeof createCompanyResponseSchema>;
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
