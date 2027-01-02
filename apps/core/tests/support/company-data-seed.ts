import { randomInt, randomUUID } from "node:crypto";
import type pg from "pg";

export type SeededBusiness = Readonly<{
  companyId: string;
  name: string;
  userIds: readonly string[];
  storageKeys: readonly string[];
  taxSubmissionIds: readonly string[];
}>;

const sharedAgencyId = "00000000-0000-4000-8000-0000000000a9";

/**
 * A business with at least one row in every company table: two people, a chat with a photo, a catalog, delivery, orders
 * with voided payments, issued boletas and one queued submission, closed and open shifts, stock history and assistants.
 * Written through the administrative connection, which row level security does not stop. A new company table needs its row here.
 */
export async function seedBusiness(admin: pg.ClientBase, name: string): Promise<SeededBusiness> {
  const companyId = randomUUID();
  const ids = new Map<string, string>();
  /** The same key answers the same uuid. */
  const id = (key: string) => ids.get(key) ?? ids.set(key, randomUUID()).get(key)!;
  const c = `'${companyId}'`;
  const u = (key: string) => `'${id(key)}'`;
  const owner = u("owner");
  const seller = u("seller");
  const hex = "a".repeat(64);
  const imageKeys = ["logo", "product", "chat", "wallet", "hero"];
  const storageKeys = [...imageKeys, "audio"].map((key) => `${companyId}-${key}`);
  const statements = [
    `INSERT INTO "Company" (id, name, country, "catalogPublished", "catalogSubdomain") VALUES (${c}, '${name}', 'PE', true, 's-${companyId.slice(0, 8)}')`,
    `INSERT INTO "user" (id, name, email, "updatedAt", "companyId", "companyRole") VALUES
      (${owner}, 'Rosa', '${id("owner")}@example.test', now(), ${c}, 'admin'), (${seller}, 'Luis', '${id("seller")}@example.test', now(), ${c}, 'seller')`,
    `INSERT INTO "BusinessFeature" ("companyId", feature) VALUES (${c}, 'whatsapp')`,
    `INSERT INTO "TeamInvitation" (id, "companyId", email, role, "invitedByUserId", "expiresAt", "sentAt") VALUES (${u("invitation")}, ${c}, 'new-${companyId.slice(0, 8)}@example.test', 'seller', ${owner}, now() + interval '1 day', now())`,
    ...imageKeys.map((key, index) => `INSERT INTO "Image" (id, "companyId", "storageKey") VALUES (${u(`image-${key}`)}, ${c}, '${storageKeys[index]}')`),
    `INSERT INTO "ImageEmbedding" ("companyId", "imageId", model, embedding, "createdAt") VALUES (${c}, ${u("image-product")}, 'test', array_fill(0.5, ARRAY[1536])::vector, now())`,
    `INSERT INTO "Warehouse" (id, "companyId", name, "nameKey") VALUES (${c}, ${c}, 'Principal', 'principal')`,
    `INSERT INTO "Branch" (id, "companyId", name, "nameKey", "warehouseId", "isMain") VALUES (${c}, ${c}, 'Principal', 'principal', ${c}, true)`,
    `INSERT INTO "BranchAssignment" ("companyId", "userId", "branchId") VALUES (${c}, ${seller}, ${c})`,
    `INSERT INTO "WarehouseAssignment" ("companyId", "userId", "warehouseId") VALUES (${c}, ${seller}, ${c})`,
    `INSERT INTO "BranchLabelPrinter" ("companyId", "branchId", printer, "updatedAt") VALUES (${c}, ${c}, '{}', now())`,

    `INSERT INTO "Product" (id, "companyId", name, currency, "qrCode", status, "createdAt", "updatedAt") VALUES (${u("product")}, ${c}, 'Polo', 'PEN', '${id("product")}', 'active', now(), now())`,
    `INSERT INTO "ProductPhoto" ("companyId", "productId", "imageId", position) VALUES (${c}, ${u("product")}, ${u("image-product")}, 0)`,
    `INSERT INTO "ProductCategory" (id, "companyId", name, "normalizedName", "updatedAt") VALUES (${u("category")}, ${c}, 'Ropa', 'ropa', now())`,
    `INSERT INTO "ProductCategoryAssignment" ("companyId", "productId", "categoryId", position) VALUES (${c}, ${u("product")}, ${u("category")}, 0)`,
    `INSERT INTO "ProductTagging" ("companyId", "productId", "taxonomyVersion", outcome, "categoryId", "sourceHash", "taggedAt") VALUES (${c}, ${u("product")}, '1', 'tagged', 'aa', 'hash', now())`,
    `INSERT INTO "ProductTag" ("companyId", "productId", "taxonomyId", kind) VALUES (${c}, ${u("product")}, 'aa', 'category')`,
    `INSERT INTO "ProductOption" (id, "companyId", "productId", name, position) VALUES (${u("option")}, ${c}, ${u("product")}, 'Talla', 0)`,
    `INSERT INTO "ProductOptionValue" (id, "companyId", "optionId", "productId", name, position) VALUES (${u("value")}, ${c}, ${u("option")}, ${u("product")}, 'M', 0)`,
    `INSERT INTO "ProductVariant" (id, "companyId", "productId", "salePrice", "qrCode", status, "combinationKey", "photoId") VALUES (${u("variant")}, ${c}, ${u("product")}, 10, '${id("variant")}', 'active', 'm', ${u("image-product")})`,
    `INSERT INTO "ProductVariantOptionValue" ("companyId", "productId", "variantId", "optionId", "valueId") VALUES (${c}, ${u("product")}, ${u("variant")}, ${u("option")}, ${u("value")})`,
    `INSERT INTO "ProductVariantVolumePrice" ("companyId", "productId", "variantId", "minQuantity", "unitPrice") VALUES (${c}, ${u("product")}, ${u("variant")}, 3, 9)`,
    `INSERT INTO "ProductPromotion" (id, "companyId", name, percent, currency, "startsOn", "endsOn", "createdAt") VALUES (${u("promotion")}, ${c}, 'Oferta', 10, 'PEN', now(), now(), now())`,
    `INSERT INTO "ProductPromotionProduct" ("companyId", "promotionId", "productId") VALUES (${c}, ${u("promotion")}, ${u("product")})`,
    `INSERT INTO "SellerDiscountCap" ("companyId", percent) VALUES (${c}, 10)`,
    `INSERT INTO "WarehouseStock" ("companyId", "warehouseId", "variantId", quantity) VALUES (${c}, ${c}, ${u("variant")}, 5)`,

    `INSERT INTO "DeliveryZone" (id, "companyId", name, enabled) VALUES (${u("zone")}, ${c}, 'Lima', true)`,
    `INSERT INTO "DeliveryZoneDepartment" ("companyId", "departmentCode", "zoneId") VALUES (${c}, '15', ${u("zone")})`,
    `INSERT INTO "DeliveryZoneProvince" ("companyId", "provinceCode", "zoneId") VALUES (${c}, '1501', ${u("zone")})`,
    `INSERT INTO "DeliveryZoneDistrict" ("companyId", "districtCode", "zoneId") VALUES (${c}, '150101', ${u("zone")})`,
    `INSERT INTO "DeliveryOption" (id, "companyId", "zoneId", method, name, enabled, "priceAmount", "priceCurrency") VALUES (${u("delivery-option")}, ${c}, ${u("zone")}, 'agency', 'Agencia', true, 5, 'PEN')`,
    `INSERT INTO "DeliveryOptionAgency" ("companyId", "optionId", method, "agencyId") VALUES (${c}, ${u("delivery-option")}, 'agency', '${sharedAgencyId}')`,
    `INSERT INTO "Quotation" (id, "companyId", destination, "createdAt") VALUES (${u("quotation")}, ${c}, '{"country":"PE","districtCode":"150101","address":null,"instructions":null}', now())`,
    `INSERT INTO "DeliveryRate" (id, "companyId", "quotationId", method, "districtCode", "priceAmount", "priceCurrency", "settingsVersion", "createdAt", "optionId") VALUES (${u("rate")}, ${c}, ${u("quotation")}, 'agency', '150101', 5, 'PEN', 1, now(), ${u("delivery-option")})`,
    `INSERT INTO "CompanyDeliverySettings" ("companyId", "storeEnabled", version) VALUES (${c}, false, 1)`,
    `INSERT INTO "CompanyCourier" (id, "companyId", enabled, "courierId") SELECT ${u("company-courier")}, ${c}, true, id FROM "Courier" LIMIT 1`,
    `INSERT INTO "FreeDelivery" (id, "companyId", name, minimum, currency, "allZones", "startsOn", "createdAt") VALUES (${u("free")}, ${c}, 'Gratis', 100, 'PEN', false, now(), now())`,
    `INSERT INTO "FreeDeliveryZone" ("companyId", "freeDeliveryId", "zoneId") VALUES (${c}, ${u("free")}, ${u("zone")})`,

    `INSERT INTO "CompanyPaymentMethod" (id, "companyId", kind, name, "nameKey", "visibleToBuyers", position, "imageId", details, "createdAt", "updatedAt") VALUES (${u("method")}, ${c}, 'digital_wallet', 'Yape', 'yape', true, 0, ${u("image-wallet")}, '{}', now(), now())`,
    `INSERT INTO "CompanyDispatchSender" ("companyId", name, "updatedAt") VALUES (${c}, 'Rosa', now())`,
    `INSERT INTO "CompanyCheckoutAppearance" ("companyId", "logoImageId", "updatedAt") VALUES (${c}, ${u("image-logo")}, now())`,
    `INSERT INTO "CompanyStorefrontContent" ("companyId", "heroImageId", "heroAlt", "updatedAt") VALUES (${c}, ${u("image-hero")}, 'Portada', now())`,
    `INSERT INTO "WalletPaymentEvent" (id, "companyId", provider, amount, currency, "senderName", "occurredAt", "receivedAt") VALUES (${u("wallet-event")}, ${c}, 'yape', 10, 'PEN', '\\x00', now() - interval '1 year', now() - interval '1 year')`,

    `INSERT INTO "Customer" (id, "companyId", "createdAt", name, "favoritePaymentMethodId") VALUES (${u("customer")}, ${c}, now(), 'Ana', ${u("method")})`,
    `INSERT INTO "Contact" (id, "companyId", "updatedAt", "whatsappAccountId", "whatsappLid", "customerId") VALUES (${u("contact")}, ${c}, now(), 'account', '${id("contact")}', ${u("customer")})`,
    `INSERT INTO "Chat" (id, "companyId", "contactId") VALUES (${u("chat")}, ${c}, ${u("contact")})`,
    `INSERT INTO "ChatMessage" (id, "companyId", "chatId", "externalId", direction, source, type, "imageId", "receivedAt", "whatsappMessageId", "uploadedByUserId") VALUES
      (${u("message")}, ${c}, ${u("chat")}, 'one', 'incoming', 'contact', 'image', ${u("image-chat")}, now(), 'one', ${seller})`,
    `INSERT INTO "ChatMessage" (id, "companyId", "chatId", "externalId", direction, source, type, "audioMediaId", "audioKey", "receivedAt", "whatsappMessageId") VALUES
      (${u("audio-message")}, ${c}, ${u("chat")}, 'two', 'incoming', 'contact', 'audio', 'media', '${storageKeys.at(-1)}', now(), 'two')`,
    `INSERT INTO "ChatMessageOutcome" ("companyId", "messageId", outcomes) VALUES (${c}, ${u("message")}, '[]')`,
    `INSERT INTO "ChatPendings" ("companyId", "chatId", pendings, "updatedAt") VALUES (${c}, ${u("chat")}, '[]', now())`,
    `INSERT INTO "MessageTrace" ("companyId", "messageId", "messageReceivedAt", "expiresAt", "startedAt", "queuedMs", "textState", stages, quotes, decisions) VALUES (${c}, ${u("message")}, now(), now() - interval '1 day', now(), 1, 'masked', '[]', '[]', '[]')`,
    `INSERT INTO "MessageMaskedText" ("companyId", "messageId", text, "expiresAt") VALUES (${c}, ${u("message")}, 'hola', now() - interval '1 day')`,
    `INSERT INTO "MessageTraceRead" (id, "companyId", "readerName", "osUser") VALUES (${u("trace-read")}, ${c}, 'founder', 'founder')`,
    `INSERT INTO "ScreenshotCase" ("companyId", "messageId", "chatId", decision, candidates, calls, "durationMs", "taxonomyVersion", "messageAt", "expiresAt") VALUES (${c}, ${u("message")}, ${u("chat")}, 'none', '[]', '[]', 1, '1', now(), now() - interval '1 day')`,
    `INSERT INTO "ChatPhotoSearch" ("companyId", "messageId", result, "askedValues", products, "otherMatter") VALUES (${c}, ${u("message")}, 'not_found', '[]', '[]', false)`,

    `INSERT INTO "CashRegister" (id, "companyId", "createdAt", "branchId") VALUES (${u("register")}, ${c}, now(), ${c})`,
    `INSERT INTO "RegisterShift" (id, "companyId", "registerId", currency, "openingAmount", "openedAt", "openedByUserId", "closedAt", "closedByUserId", "countedAmount", "expectedCash", difference, summary) VALUES
      (${u("shift")}, ${c}, ${u("register")}, 'PEN', 0, now(), ${seller}, now(), ${owner}, 10, 10, 0, '{}')`,
    `INSERT INTO "RegisterExpense" (id, "companyId", "shiftId", amount, motive, "recordedAt", "recordedByUserId", "voidedAt", "voidedByUserId") VALUES (${u("expense")}, ${c}, ${u("shift")}, 1, 'Bolsas', now(), ${seller}, now(), ${owner})`,
    // A paid order of the till, and an unconfirmed catalog order old enough for the cleanup of expired ones.
    `INSERT INTO "Order" (id, "companyId", "branchId", number, currency, total, "itemsTotal", "createdAt", "sellerId", "cashierId", "registerShiftId", "stockDeducted", "stockWarehouseId") VALUES
      (${u("order")}, ${c}, ${c}, 1001, 'PEN', 10, 10, now(), ${seller}, ${seller}, ${u("shift")}, true, ${c})`,
    `INSERT INTO "Order" (id, "companyId", "branchId", number, currency, total, "itemsTotal", "createdAt", "fromCatalog") VALUES (${u("catalog-order")}, ${c}, ${c}, 1002, 'PEN', 10, 10, now() - interval '1 year', true)`,
    `INSERT INTO "OrderItem" (id, "companyId", "orderId", "variantId", "productName", "variantAttributes", quantity, "unitPrice", subtotal, "orderCreatedAt")
      SELECT ${u("item")}, ${c}, id, ${u("variant")}, 'Polo', '{}', 1, 10, 10, "createdAt" FROM "Order" WHERE id = ${u("order")}`,
    `INSERT INTO "OrderBuyer" ("orderId", "companyId", "contactId", name) VALUES (${u("order")}, ${c}, ${u("contact")}, 'Ana')`,
    `INSERT INTO "OrderMessage" ("companyId", "orderId", "messageId", "createdAt") VALUES (${c}, ${u("order")}, ${u("message")}, now())`,
    `INSERT INTO "Payment" (id, "companyId", "orderId", amount, currency, method, status, data) VALUES (${u("payment")}, ${c}, ${u("order")}, 10, 'PEN', 'cash', 'voided', '{}')`,
    `INSERT INTO "OrderReview" (id, "companyId", "orderId", "reviewedById", origin, "shownPoints", "correctedItems", "changesThrough", "confirmedThrough", "confirmedAt") VALUES (${u("review")}, ${c}, ${u("order")}, ${seller}, 'detail', '[]', 0, 0, 0, now())`,
    `INSERT INTO "OrderLinkAction" (id, "companyId", "orderId", "userId", action, "takenAt") VALUES (${u("link-action")}, ${c}, ${u("order")}, ${seller}, 'copy', now())`,
    `INSERT INTO "AutomaticReplySettings" ("companyId", mode, "switchedOnAt", "updatedAt") VALUES (${c}, 'attends', now(), now())`,
    `INSERT INTO "OrderTaking" ("companyId", id, "chatId", "contactId", "orderId", "handoverMessageId", "handedOverAt", data) VALUES (${c}, ${u("taking")}, ${u("chat")}, ${u("contact")}, ${u("order")}, ${u("message")}, now(), '{}')`,
    `INSERT INTO "TeamNotice" ("companyId", id, kind, data, "orderId", "messageId", "dedupeKey") VALUES (${c}, ${u("team-notice")}, 'total_changed', '{}', ${u("order")}, ${u("message")}, 'total')`,
    `INSERT INTO "ProviderMessageCount" ("companyId", "externalNumberId", month, sent) VALUES (${c}, '1', '2026-12', 1)`,
    `INSERT INTO "BuyerReply" ("companyId", "messageId", id, "chatId", "orderId", content, text, "writtenBy", state) VALUES (${c}, ${u("message")}, ${u("reply")}, ${u("chat")}, ${u("order")}, '{}', 'Listo', 'fixed', 'saved')`,
    `INSERT INTO "ReplyTurn" ("companyId", "messageId", "chatId", reading, state, "replyMessageId", "dueAt") VALUES (${c}, ${u("message")}, ${u("chat")}, '{}', 'replied', ${u("message")}, now())`,
    `INSERT INTO "PendingResolution" ("companyId", id, "chatId", "messageId", "pendingId", kind, "orderId", item, "pendingsBefore", "pendingsAfter", "readyBefore", "userId", "createdAt") VALUES
      (${c}, ${u("resolution")}, ${u("chat")}, ${u("message")}, ${u("pending")}, 'added', ${u("order")}, '{}', '[]', '[]', false, ${seller}, now())`,
    `INSERT INTO "OrderItemChange" (id, "companyId", "orderId", "messageId", position, seq, kind, after, decision, "reviewId", "resolutionId") VALUES (${u("change")}, ${c}, ${u("order")}, ${u("message")}, 0, 1, 'added', '{}', 'applied', ${u("review")}, ${u("resolution")})`,
    `INSERT INTO "UnrecognizedPending" ("companyId", id, "chatId", "messageId", source, quantity, "orderId", "attachedAt", "lastChangedAt", "createdAt") VALUES (${c}, ${u("unrecognized")}, ${u("chat")}, ${u("message")}, 'photo', 1, ${u("order")}, now(), now(), now())`,

    `INSERT INTO "StockAdjustment" (id, "companyId", "userId", "createdAt") VALUES (${u("adjustment")}, ${c}, ${owner}, now())`,
    `INSERT INTO "StockMovement" (id, "companyId", "warehouseId", "variantId", kind, quantity, "resultingStock", "adjustmentId", "userId") VALUES (${u("movement")}, ${c}, ${c}, ${u("variant")}, 'adjustment', 5, 5, ${u("adjustment")}, ${owner})`,

    `INSERT INTO "FiscalProfile" ("companyId", "taxId", "legalName", address, "districtCode", "establishmentCode", "updatedAt", "updatedBy") VALUES (${c}, '20000000001', 'Store SAC', 'Av. 1', '150101', '0000', now(), ${owner})`,
    `INSERT INTO "DocumentSeries" ("companyId", kind, series, "nextNumber") VALUES (${c}, 'sales_note', 'NV01', 3)`,
    // An issued boleta on the paid order, and a queued one that is due, on the catalog order.
    ...[["order", "document", 1], ["catalog-order", "queued-document", 2]].map(([order, document, number]) =>
      `INSERT INTO "SaleDocument" (id, "companyId", "orderId", kind, series, number, "requestedAt", "taxableAmount", "taxAmount", "totalAmount", currency, document, "pdfSource")
        VALUES (${u(String(document))}, ${c}, ${u(String(order))}, 'consumer', 'B001', ${number}, now(), 8.47, 1.53, 10, 'PEN', '{}', 'own')`),
    `INSERT INTO "TaxSubmission" ("saleDocumentId", "companyId", status, "issuedAt", "xmlStoredAt") VALUES (${u("document")}, ${c}, 'issued', now(), now())`,
    `INSERT INTO "TaxSubmission" ("saleDocumentId", "companyId", status, "nextCheckAt") VALUES (${u("queued-document")}, ${c}, 'queued', now() - interval '1 hour')`,
    `INSERT INTO "TaxSubmissionAlert" ("companyId", "saleDocumentId", problem, reason, "startedAt", status) VALUES (${c}, ${u("queued-document")}, 'send_stopped', 'not_recorded', now(), 'pending')`,
    `INSERT INTO "TaxSubmissionXml" ("companyId", "saleDocumentId", content, sha256, "byteSize", "fetchedAt") VALUES (${c}, ${u("document")}, '<xml/>', 'hash', 6, now())`,
    `INSERT INTO "OrderDocumentRequest" (id, "companyId", "orderId", state, attended, "dueAt") VALUES (${u("document-request")}, ${c}, ${u("order")}, 'due', true, now())`,
    `INSERT INTO "SaleDocumentShare" (id, "companyId", "saleDocumentId") VALUES (${u("share")}, ${c}, ${u("document")})`,

    `INSERT INTO "SocialAccountConnection" (id, "companyId", channel, "accountId", "displayName", status, access, "connectedByUserId", "connectedAt", "updatedAt") VALUES (${u("social")}, ${c}, 'tiktok', '${id("social")}', 'Store', 'connected', '\\x00', ${owner}, now(), now())`,
    // A connected number is unique across businesses, so each seed makes its own.
    `INSERT INTO "MessagingConnection" (id, "companyId", "phoneNumber", "externalAccountId", "externalNumberId", status, access, "connectedAt", "updatedAt") VALUES (${u("messaging")}, ${c}, '+519${randomInt(10_000_000, 100_000_000)}', '1', '2', 'connected', '\\x00', now(), now())`,
    `INSERT INTO "LinkedStoreNumber" ("companyId", "whatsappAccountId", "phoneNumber", "reportedAt") VALUES (${c}, 'account', '+51988111222', now())`,
    `INSERT INTO "MessagingNumberMark" (id, "companyId", "externalNumberId", kind, at) VALUES (${u("number-mark")}, ${c}, '2', 'ended', now())`,
    `INSERT INTO "SocialPublication" (id, "companyId", channel, "contentType", "startedAt", "updatedAt") VALUES (${u("publication")}, ${c}, 'tiktok', 'video', now(), now())`,
    `INSERT INTO "SocialPublicationProduct" ("companyId", "publicationId", "productId") VALUES (${c}, ${u("publication")}, ${u("product")})`,

    `INSERT INTO "oauthClient" (id, "clientId", "redirectUris") VALUES (${u("client")}, '${id("client")}', '{}')`,
    `INSERT INTO "AssistantConnection" (id, "companyId", "authorizedByUserId", "oauthClientId", "returnKind", scopes, "authorizedAt") VALUES (${u("connection")}, ${c}, ${owner}, '${id("client")}', 'this_device', '{products:read}', now())`,
    `INSERT INTO "AssistantCreateKey" ("companyId", "connectionId", key, "inputFingerprint", "productId", "createdAt") VALUES (${c}, ${u("connection")}, 'key', '${hex}', ${u("product")}, now())`,
    `INSERT INTO "AssistantWriteAudit" (id, "companyId", "connectionId", "oauthClientId", "returnKind", "authorizedByUserId", operation, "productId", changes, "photoSources", "createdAt") VALUES
      (${u("audit")}, ${c}, ${u("connection")}, '${id("client")}', 'this_device', ${owner}, 'create_product', ${u("product")}, '[{}]', '[]', now())`,
  ];
  // The agency catalog is empty in the test database. One disabled agency, shared by every seeded business.
  await admin.query(`INSERT INTO "DeliveryAgency" (id, "courierId", name, address, "districtCode", enabled)
    SELECT '${sharedAgencyId}', id, 'Test agency', 'Av. 1', '150101', false FROM "Courier" ORDER BY id LIMIT 1 ON CONFLICT (id) DO NOTHING`);
  await admin.query("BEGIN");
  try {
    for (const statement of statements) {
      const { rowCount } = await admin.query(statement);
      if (rowCount === 0) throw new Error(`The seed inserted nothing: ${statement}`);
    }
    await admin.query("COMMIT");
  } catch (error) {
    await admin.query("ROLLBACK");
    throw error;
  }
  return { companyId, name, userIds: [id("owner"), id("seller")], storageKeys, taxSubmissionIds: [id("document"), id("queued-document")] };
}

