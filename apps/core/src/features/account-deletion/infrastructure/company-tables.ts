/**
 * The only place where this feature reads other features' tables. A new table must be added here, or classified below:
 * the classification test compares both with the database.
 *
 * `companyTables` holds every table with `companyId` (but `user`), children first: deleting a business deletes them in
 * this order, and the order is global, so no feature could guarantee it by deleting its own part.
 */
export const companyTables = [
  "AssistantCreateKey", "AssistantWriteAudit", "AutomaticReplySettings", "ReplyTurn", "BuyerReply", "OrderTaking", "TeamNotice", "ProviderMessageCount", "OrderDocumentRequest", "SaleDocumentShare", "BranchAssignment", "BranchLabelPrinter", "ChatMessageOutcome", "ChatPendings",
  "CompanyCheckoutAppearance", "CompanyCourier", "CompanyDispatchSender", "CompanyStorefrontContent", "DeliveryOptionAgency",
  "DeliveryRate", "DeliveryZoneDepartment", "DeliveryZoneDistrict", "DeliveryZoneProvince", "DocumentSeries", "FiscalProfile",
  "FreeDeliveryZone", "ImageEmbedding", "MessageMaskedText", "MessagingConnection", "LinkedStoreNumber", "MessagingNumberMark", "MessageTrace", "MessageTraceRead", "OrderBuyer", "OrderItem",
  "OrderItemChange", "OrderLinkAction", "OrderMessage", "Payment", "ProductCategoryAssignment", "ProductPhoto",
  "ProductPromotionProduct", "ProductTag", "ProductVariantOptionValue", "ProductVariantVolumePrice", "RegisterExpense",
  "ScreenshotCase", "ChatPhotoSearch", "SellerDiscountCap", "SocialAccountConnection", "SocialPublicationProduct",
  "StockMovement", "StockAdjustment", "BusinessFeature",
  "TaxSubmissionAlert", "TaxSubmissionXml", "TeamInvitation", "UnrecognizedPending", "WalletPaymentEvent", "WarehouseAssignment",
  "WarehouseStock", "AssistantConnection", "CompanyDeliverySettings", "DeliveryOption", "FreeDelivery", "OrderReview",
  "PendingResolution", "ProductCategory", "ProductOptionValue", "ProductPromotion", "ProductTagging", "ProductVariant", "Quotation",
  "SocialPublication", "TaxSubmission", "ChatMessage", "DeliveryZone", "ProductOption", "SaleDocument", "Order", "Product", "Chat",
  "RegisterShift", "CashRegister", "Contact", "Branch", "Customer", "CompanyPaymentMethod", "Warehouse", "Image",
] as const;

export type CompanyTable = (typeof companyTables)[number];

/** Deleted with a person. `user` carries `companyId` and goes with the company in the last step. */
export const accountTables = ["user", "session", "account", "verification", "PushDevice", "AccountSignup", "oauthClient", "oauthRefreshToken", "oauthAccessToken", "oauthConsent"] as const;

/** Catalogs, keys and counters: no business owns them. */
export const sharedTables = ["Courier", "DeliveryAgency", "jwks", "AccountSignupDay", "oauthResource", "oauthClientResource", "oauthClientAssertion"] as const;

/** Company data without `companyId`, with the table it hangs from. None today. */
export const throughParentTables: Readonly<Record<string, string>> = {};
