import type { DispatchDate } from "@shared/dispatch-date";
import { touchTakings } from "@core/src/features/automatic-replies/taking-composition";
import { applicationEventBus } from "@core/src/composition/event-bus";
import type { ReaderStages } from "@core/src/features/orders/application/reader/stages";
import { chatOrderBuyerCopy } from "@core/src/features/orders/domain/chat-order";
import type { EventBusError, ScheduledJobHandler } from "@core/src/shared/events/application/contracts";
import { createCompleteOrder, type CreateCompleteOrderInput } from "@core/src/features/orders/application/create-complete-order";
import { enableOrderCheckout, getOrderCheckout, confirmOrderCheckout, confirmCheckoutDelivery, lookupCheckoutCustomer, type CheckoutCustomerDependencies, type CheckoutCustomerOutcome, type CheckoutLookupInput, type CheckoutDependencies, type CheckoutPhotoError, type GetOrderCheckoutDependencies, type ConfirmOrderCheckoutInput, type ConfirmCheckoutDeliveryInput } from "@core/src/features/orders/application/checkout";
import { findCheckoutOrder, findCheckoutOrderForUpdate as findAnyCheckoutOrderForUpdate, findCheckoutState, findCheckoutContact, saveCheckoutBilling, saveCheckoutBuyer as storedSaveCheckoutBuyer, saveCheckoutConfirmed as storedSaveCheckoutConfirmed, saveCheckoutEnabled, saveCheckoutCustomer } from "@core/src/features/orders/infrastructure/checkout-repository";
import { canAccessBuyerPayment, type CheckoutAccess, type CheckoutError } from "@core/src/features/orders/domain/checkout";
import { saveTakenDetails, type SaveTakenDetailsDependencies, type SaveTakenDetailsInput } from "@core/src/features/orders/application/save-taken-details";
import { completeTakenOrder } from "@core/src/features/orders/application/complete-taken-order";
import { registerTakenCapture, type RegisterTakenCaptureInput } from "@core/src/features/orders/application/register-taken-capture";
import { readTakenOrder, type ReadTakenOrderError, type TakenOrderStock } from "@core/src/features/orders/application/read-taken-order";
import { moveDispatchDay } from "@core/src/features/orders/application/move-dispatch-day";
import type { OrderAccess, SellingAccess } from "@core/src/features/orders/application/create-order";
import type { WorkplaceAccess } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { branches, saleBranch, saleStockScope, withMainStock } from "@core/src/features/branches/composition";
import type { OrderPlace } from "@shared/contracts/branches";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { findOrderPlaces } from "@core/src/features/orders/infrastructure/order-place-repository";
import { readReplyState } from "@core/src/features/orders/application/read-reply-state";
import { settleNotice } from "@core/src/features/orders/application/settle-notice";
import { isChangeNoticeArmed } from "@core/src/features/orders/domain/change-notice";
import { paymentStandingOf } from "@core/src/features/orders/domain/payment-standing";
import { markLinkChangeNotice } from "@core/src/features/orders/infrastructure/order-repository";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import { removeOrderPersonName } from "@core/src/features/orders/infrastructure/person-name-remover";
import { orderStockReader } from "@core/src/features/orders/infrastructure/order-stock-reader";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { SalePlace } from "@core/src/features/orders/application/create-order";
import { readDiscountLimit } from "@core/src/features/orders/application/read-discount-limit";
import { log, bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import { randomUUID } from "node:crypto";
import { classifyPersistenceFailure, isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import type { ContainedFailure, TransactionEndingError } from "@core/src/shared/application/contained-failure";
import { createInTransactionPublisher, type InTransactionRegistry } from "@core/src/shared/events/application/in-transaction-events";
import { recoverDueStockDeductions, STOCK_DEDUCTION_FAILURE_QUARANTINE_MINUTES, STOCK_DEDUCTION_RECOVERY_LAST_PASS_START_MS, STOCK_DEDUCTION_RECOVERY_PASS_BUDGET, STOCK_DEDUCTION_RECOVERY_PASS_OFFSETS_MS, type RecoverDueStockDeductionsDependencies } from "@core/src/features/orders/application/recover-due-stock-deductions";
import { containedDeductionOutcome, containedServeOutcome, deductDueOrderStock, serveWaitingOrders, type DeductDueStockDependencies, type DeductionOutcome, type ServeOutcome, type StockEvent } from "@core/src/features/orders/application/deduct-due-stock";
import type { RegisterShiftId } from "@core/src/features/orders/domain/order";
import { getOrderAggregateByNumber } from "@core/src/features/orders/application/get-order-by-number";
import { salesSnapshot, type SalesReadError } from "@core/src/features/orders/infrastructure/sales-read";
import { countSalesPerBucket } from "@core/src/features/orders/infrastructure/sales-per-bucket-read";
import { salesSummaryOperations } from "@core/src/features/orders/composition-sales-summary";
import { soldVariantsOperations } from "@core/src/features/orders/composition-sold-variants";
import { hasAnyOrder } from "@core/src/features/orders/application/has-any-order";
import { summarizeUnpaidOrders } from "@core/src/features/orders/application/summarize-unpaid-orders";
import { describeDispatchStock, listDispatchQueue, type ListDispatchQueueDependencies, type ListDispatchQueueError, type ListDispatchQueueInput } from "@core/src/features/orders/application/list-dispatch-queue";
import { readDispatchQueueMax } from "@core/src/features/orders/infrastructure/dispatch-queue-env";
import { readWalletMatchLimits } from "@core/src/features/orders/infrastructure/wallet-match-env";
import { buyerLanguageForCountry } from "@core/src/features/orders/infrastructure/countries/buyer-language";
import { peruNameMatchRules } from "@core/src/features/orders/infrastructure/countries/peru/name-match-rules";
import type { Country } from "@shared/country";
import type { NameMatchRules } from "@core/src/features/orders/domain/name-match";
import { describeDispatchReadiness, toReadinessSubject, type DispatchStock } from "@core/src/features/orders/domain/dispatch-readiness";
import { describeOrderStockDue } from "@core/src/features/orders/application/describe-order-stock-due";
import { parseStockQuantity, type NonNegativeInteger, type StockDue, type VariantStock } from "@core/src/features/orders/domain/stock-deduction";
import { existsOrder, findCheckoutPaymentChoice, findOrderCustomer, findPaymentMethodNames, findDispatchCandidates, findOrderAggregateByNumber as findAnyOrderAggregateByNumber, summarizeUnpaidOrders as summarizeUnpaidInDatabase, listCompaniesWithOverdueStockDeductions, listOverdueOrderIds, listWaitingOrderIds, loadStockOrders, lockOrdersSkipLocked, saveLineDeductions as storedSaveLineDeductions, saveStockDeductions as storedSaveStockDeductions, readShiftSales, findOrderFirstMessageAt } from "@core/src/features/orders/infrastructure/order-repository";
import { err, map, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { afterTransactionCommit, getCompanyId, requireActiveTransaction, requireNoActiveTransaction, setLocalTimeouts, withinReadSnapshot, withinSavepoint, withinTransaction, withTenantIsolation, type TransactionOptions } from "@core/src/shared/infrastructure/persistance";
import { deliverySettings } from "@core/src/features/delivery-settings";
import { dispatchDayChange } from "@core/src/features/orders/domain/delivery-dispatch";
import type { DispatchScheduleChange } from "@core/src/features/orders/domain/order-state-machine";
import { setOrderDelivery, type SetDeliveryInput } from "@core/src/features/orders/application/set-delivery";
import { editOrder, type CustomerEditEvent, type EditOrderDependencies, type EditOrderInput } from "@core/src/features/orders/application/edit-order";
import { orderRevisions } from "@core/src/features/orders/domain/order-revisions";
import type { OrderItemChanges } from "@core/src/features/orders/domain/order-edit";
import { resolveShippingCost as resolveRatedShippingCost } from "@core/src/features/orders/application/resolve-delivery-selection";
import { type OrderAggregate, type TaxSubmissionLock } from "@core/src/features/orders/domain/order-state-machine";
import { rejectPendingCatalogOrder } from "@core/src/features/orders/application/reject-pending-catalog-order";
import { buildCheckoutUrl, type CheckoutUrlError } from "@core/src/features/orders/application/checkout-url";
import { readCatalogSettings } from "@core/src/features/catalog/infrastructure/catalog-settings-repository";
import { storefrontConfig } from "@core/src/features/catalog/infrastructure/storefront-config";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { createCatalogOrder, type CatalogOrderAccess, type CreateCatalogOrderError, type CreateCatalogOrderInput } from "@core/src/features/orders/application/create-catalog-order";
import { z } from "zod";
import { createOrder, type CreateOrderDependencies } from "@core/src/features/orders/application/create-order";
import { registerPayment, recordPayment, type RegisterPaymentDependencies } from "@core/src/features/orders/application/register-payment";
import { confirmWalletPayment, type ConfirmWalletPaymentDependencies } from "@core/src/features/orders/application/confirm-wallet-payment";
import { confirmWithWalletPayment, type ConfirmWithWalletPaymentDependencies } from "@core/src/features/orders/application/confirm-with-wallet-payment";
import { listWalletCandidates } from "@core/src/features/orders/application/list-wallet-candidates";
import { matchWalletPayment, type MatchWalletPaymentDependencies } from "@core/src/features/orders/application/match-wallet-payment";
import { createMatchWalletPaymentHandlers } from "@core/src/features/orders/application/match-wallet-payment-handler";
import { walletPaymentReads } from "@core/src/features/wallet-payments/reads-composition";
import { reportPayment, type ReportPaymentDependencies } from "@core/src/features/orders/application/report-payment";
import { rejectPayment, type RejectPaymentDependencies } from "@core/src/features/orders/application/reject-payment";
import { voidPayment, type VoidPaymentDependencies } from "@core/src/features/orders/application/void-payment";
import { registerImmediateSale, type RegisterImmediateSaleDependencies } from "@core/src/features/orders/application/register-immediate-sale";
import { cancelOrder, type CancelOrderDependencies } from "@core/src/features/orders/application/cancel-order";
import { updateOrderShipping, type UpdateOrderShippingDependencies } from "@core/src/features/orders/application/update-order-shipping";
import { registerShipment, registerDelivery, type FulfillOrderDependencies } from "@core/src/features/orders/application/fulfill-order";
import { getOrderAggregate } from "@core/src/features/orders/application/read-order-aggregate";
import { readOrderCustomer } from "@core/src/features/orders/application/read-order-customer";
import { readOrderPaymentMethods } from "@core/src/features/orders/application/read-order-payment-methods";
import { countOrderAggregates, listOrderAggregates } from "@core/src/features/orders/application/list-order-aggregates";
import { listOrders } from "@core/src/features/orders/application/read-orders";
import { deleteExpiredMessageTraces, type DeleteExpiredMessageTracesDependencies, type DeleteExpiredMessageTracesInput } from "@core/src/features/orders/application/delete-expired-message-traces";
import { reportVerdictLabels, type ReportVerdictLabelsInput } from "@core/src/features/orders/application/report-verdict-labels";
import { countVerdicts } from "@core/src/features/orders/infrastructure/verdict-counts";
import { readVerdictReportTimeoutMs } from "@core/src/features/orders/infrastructure/verdict-report-env";
import { deleteExpiredMessageTraces as deleteCompanyExpiredMessageTraces, findTraceQuotes, saveMessageTrace, listCompaniesWithExpiredMessageTraces, readAuditedMessageTraces, type TraceReadAudit } from "@core/src/features/orders/infrastructure/message-trace-repository";
import { deleteExpiredCatalogOrders, type DeleteExpiredCatalogOrdersDependencies, type DeleteExpiredCatalogOrdersInput } from "@core/src/features/orders/application/delete-expired-catalog-orders";
import type { AggregatePage } from "@core/src/features/orders/application/list-order-aggregates";
import { allocateOrderNumber, findOrderNumbers, findChatOrderTargetForUpdate, findChatOrderTarget, findChatOrdersOpenedSince, saveItemChanges as storedSaveOrderItemChanges, saveOrderCustomer as storedSaveOrderCustomer, saveOrderBilling, recordProcessedMessage, savePendingOrder, saveDelivery as storedSaveDelivery, savePayment as storedSavePayment, updatePayment as storedUpdatePayment, saveCompletion, saveStockDeduction as storedSaveStockDeduction, saveFulfillment, saveDispatchSchedule as storedSaveDispatchSchedule, saveCancellation as storedSaveCancellation, findOrderAggregate as findAnyOrderAggregate, findOrderAggregates, findOrderAddition, saveOrderAddition, countOrderAggregates as countOrderAggregateRows, findOrderAggregatesByIds, findOrderForUpdate as findAnyOrderForUpdate, findEligibleReportsBefore, findReportForMatch, findOrderForSaleDocument as findSaleDocumentOrder, lockOrderTaxSubmissionLock as lockTaxSubmissionLock, setTaxSubmissionLock as saveTaxSubmissionLock, findOrders, orderExists, readCatalogOrderConfirmation as readConfirmation, listCompaniesWithExpiredCatalogOrders, deleteExpiredCatalogOrders as deleteCompanyExpiredCatalogOrders } from "@core/src/features/orders/infrastructure/order-repository";
import { findSellableVariants, findSellableVariantStock, findProductIdsOfVariants, findProductNoticeNames, lockVariantStock, deductStockBulk, restoreStockBulk, findVariantStock, searchSaleCatalog, findVariantPricing } from "@core/src/features/products";
import { ensureCustomerForContact, lockContact } from "@core/src/features/contacts";
import { moveContactToCustomer } from "@core/src/features/contacts/composition";
import { settleCheckoutCustomer, rememberOrderDetails, lookupCustomer } from "@core/src/features/customers/composition";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";
import { findOrderContact as findOrderContactOf, setOrderCustomer as setOrderCustomerLink } from "@core/src/features/orders/infrastructure/order-repository";
import * as customerCapabilities from "@core/src/features/customers/composition";
import * as contactCapabilities from "@core/src/features/contacts/composition";
import * as customers from "@core/src/features/customers/composition";
import type { CreateCustomerEvent } from "@core/src/features/orders/application/create-order";
import { findOrderSourceMessage } from "@core/src/features/chats/composition";
import { findRecentChatMessages, hasOutgoingMessageBetween } from "@core/src/features/chats/composition";
import { loadReadingContext as loadReadingContextWith, type ReadingMessage } from "@core/src/features/orders/application/reader/load-reading-context";
import { findMaskedTexts } from "@core/src/features/orders/infrastructure/message-masked-text-lookup";
import { findPhotoSearches, insertPhotoSearch } from "@core/src/features/orders/infrastructure/chat-photo-search-repository";
import { findShopCurrency } from "@core/src/features/orders/infrastructure/shop-currency-lookup";
import { readReadingBudgets, readReadingLimits } from "@core/src/features/orders/infrastructure/reading-budgets-env";
import { createReadingDeadline, withAbort } from "@core/src/features/orders/infrastructure/reader/runtime/reading-deadline";
import type { PublishBuyerReplyDue, ReplyCapabilities } from "@core/src/features/orders/application/reply-capabilities";
import { applyChatMessage, type ApplyChatMessageDependencies } from "@core/src/features/orders/application/apply-chat-message";
import { createChatMessageDeadLetterHandler, createChatMessageHandler, type ChatMessageHandlerDependencies } from "@core/src/features/orders/application/chat-message-handler";
import { chatMessageDeadlineMs, chatMessagePolicy } from "@core/src/features/orders/application/chat-message-policy";
import type { PublishChatMessageProcessed } from "@core/src/features/orders/application/events";
import { buildMessageTrace } from "@core/src/features/orders/application/reader/build-message-trace";
import { createLegacyShadowReader } from "@core/src/features/orders/application/reader/legacy-shadow-reader";
import { readShadowConfig } from "@core/src/features/orders/infrastructure/reader/shadow-config";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";
import { readChatReaderEnv } from "@core/src/features/orders/infrastructure/chat-reader-env";
import { findChatMemory, findChatPendings, findChatPendingsForUpdate, findChatLastAsk, saveChatLastAsk, saveChatPendings, saveLastIncomingPhotoOfMessageChat } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { deleteUnrecognizedPendings, findAnsweredUnrecognizedForUpdate, markUnrecognizedAnswered } from "@core/src/features/orders/infrastructure/unrecognized-pending-repository";
import { findLiveResolutions, markResolutionRepeated } from "@core/src/features/orders/infrastructure/pending-resolution-repository";
import { recordFailedChatMessage } from "@core/src/features/orders/application/record-failed-chat-message";
import { confirmOrderReview, type ConfirmOrderReviewInput } from "@core/src/features/orders/application/confirm-order-review";
import { loadOrderReview, type LoadOrderReviewInput } from "@core/src/features/orders/application/load-order-review";
import { readOrderItemPhotos } from "@core/src/features/orders/application/read-order-item-photos";
import type { PickerCatalogQuery } from "@core/src/features/products";
import type { OrderLinkActionId } from "@core/src/features/orders/domain/order-review";
import { recordLinkAction, recordReplyLink, type RecordLinkActionInput } from "@core/src/features/orders/application/record-link-action";
import { loadOrderLinkMessage, type LoadOrderLinkMessageInput } from "@core/src/features/orders/application/load-order-link-message";
import { findChangesAfter, findChangesByIds, findChangeNoticeFacts, findLatestChatOrder, findOrderChanges, findReview, findReviewListFacts, markChangesReviewed, saveLinkAction, saveReview, settleUnreviewedChanges } from "@core/src/features/orders/infrastructure/order-review-repository";
import { pointsOfOrder, reviewStatus } from "@core/src/features/orders/domain/order-review";
import { findLaterChanges, findLaterMessageChanges, findMessageChanges, findNextChangePosition, findResolutionChanges, saveResolutionChanges, findUnverdictedChanges, markMessageUndone, releaseSupersededChanges, saveMessageChanges, saveSellerActedAt, setUndoneVerdicts, setVerdictsForEdit } from "@core/src/features/orders/infrastructure/message-change-repository";
import { clearUnrecognizedAnswered, findAnsweredUnrecognizedByMessage, findUnrecognizedMessageIds } from "@core/src/features/orders/infrastructure/unrecognized-pending-repository";
import { findPendingResolution, findResolutionsOfMessages, findResolvedMessageIds, insertPendingResolution, markResolutionUndone } from "@core/src/features/orders/infrastructure/pending-resolution-repository";
import { loadChatPendings } from "@core/src/features/orders/application/load-chat-pendings";
import { resolvePending, type ResolvePendingInput } from "@core/src/features/orders/application/resolve-pending";
import { askAboutPending, type AskAboutPendingInput } from "@core/src/features/orders/application/ask-about-pending";
import { undoResolution } from "@core/src/features/orders/application/undo-resolution";
import type { PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import { undoMessageChanges, type UndoMessageError, type UndoMessageInput } from "@core/src/features/orders/application/undo-message-changes";
import type { OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import { createChatReaderFromEnv } from "@core/src/features/orders/infrastructure/chat-reader-from-env";
import { readerStagesFromEnv } from "@core/src/features/orders/infrastructure/reader/runtime/reader-stages-from-env";
import { readChatMessageLimits } from "@core/src/features/orders/infrastructure/chat-message-limits-env";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import { findOutcome, insertFailedOutcome, recordOutcome } from "@core/src/features/orders/infrastructure/chat-message-outcome-repository";
import { saveScreenshotCase, type SaveScreenshotCaseInput } from "@core/src/features/orders/application/save-screenshot-case";
import { deleteExpiredScreenshotCases, type DeleteExpiredScreenshotCasesDependencies, type DeleteExpiredScreenshotCasesInput } from "@core/src/features/orders/application/delete-expired-screenshot-cases";
import { reportScreenshotCases, type ReportScreenshotCasesInput } from "@core/src/features/orders/application/report-screenshot-cases";
import { markCorrectedCases } from "@core/src/features/orders/application/mark-corrected-cases";
import { countScreenshotCases, deleteExpiredScreenshotCases as deleteCompanyExpiredScreenshotCases, insertScreenshotCase, listCompaniesWithExpiredScreenshotCases, recordCorrectedProduct, recordResolvedProduct } from "@core/src/features/orders/infrastructure/screenshot-case-repository";
import { readScreenshotCaseSettings } from "@core/src/features/orders/infrastructure/screenshot-case-env";
import { findRecentPhotoProducts } from "@core/src/features/orders/infrastructure/recent-photo-products";
import { claimNotice, findNoticeState, findProviderMessage, releaseNotice, saveNoticeDecision } from "@core/src/features/orders/infrastructure/chat-message-notice-repository";
import type { ClaimedNotice } from "@core/src/features/orders/domain/seller-notice";
import { describeChatMessageNotice as describeNotice, type NoticeLocale } from "@core/src/features/orders/application/describe-chat-message-notice";
import { findSellerNoticeTarget } from "@core/src/features/orders/application/find-seller-notice-target";
import { findCustomerMessage } from "@core/src/features/orders/application/find-customer-message";
import { paymentCaptureOf } from "@core/src/features/orders/domain/payment-capture";
import { peruCaptureRules } from "@core/src/features/orders/infrastructure/countries/peru/payment-capture-rules";
import { takenDataOf } from "@core/src/features/orders/domain/taken-words";
import { storedHandover } from "@core/src/features/orders/domain/reader/masking";
import type { HandoverInput } from "@core/src/features/orders/domain/reader/readings";
import type { TakingPurchase } from "@core/src/features/orders/domain/taking-purchase";
import type { AttachOrder, HandoverAnswer, SellerMessage, SellerMessageError, SellerOrderPorts } from "@core/src/features/orders/application/reply-capabilities";
import { findOpenQuestions } from "@core/src/features/orders/application/find-open-questions";
import { findChatQuestionStates, findMessageChats, findMessageTimes, findOrderQuestionFacts, findOutcomes } from "@core/src/features/orders/infrastructure/open-question-repository";
import { findChatOrders } from "@core/src/features/orders/application/find-chat-orders";
import { findOrderInProgress, findOrderMarks } from "@core/src/features/orders/infrastructure/chat-order-repository";
import { renderSellerNotice } from "@core/src/features/orders/presentation/seller-notice-texts";
import { products } from "@core/src/features/products/composition";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import type { ProductId } from "@core/src/features/products/domain/product";
import { findAvailablePublicImage, readImageBytes, readImageText, resolvePublicImages } from "@core/src/shared/images";
import { companyPaymentMethods } from "@core/src/features/companies";
import type { ImageId, VariantId } from "@core/src/features/products/domain/product";
import { readSaleCatalog, readSaleVariantPrices } from "@core/src/features/orders/application/read-sale-prices";
import { orderDiscountDependencies } from "@core/src/features/orders/discount-composition";
import { countOrdersByDiscount, type DiscountUsageInput } from "@core/src/features/orders/application/count-orders-by-discount";
import { readDiscountUsage } from "@core/src/features/orders/infrastructure/discount-usage-repository";
import { orderForSaleDocumentOf, orderStateMachine, previewOrderTotal } from "@core/src/features/orders/domain/order-state-machine";
import type { BuyerPaymentView } from "@shared/contracts/orders";
import type { CompanyId, ContactId, OrderId, OrderItemId, PaymentId, UserId } from "@core/src/features/orders/domain/order";
import type { FindAskedByYoyos } from "@core/src/features/orders/application/asked-by-yoyos";
import { findDocumentClosedOrderIds, findOrderClosing, saveOrderClosing } from "@core/src/features/orders/infrastructure/order-closing-repository";
import { addToldDoubt, findCompanyCourierCodes, findCourierAgencies, findCouriers, findOrdersAwaitingDelivery, findOrdersAwaitingVoucher, findReceptionCandidates, findVoucherCandidates, isVoucherNumberUsed, saveDeliveredMessage, saveShipmentVoucher } from "@core/src/features/orders/infrastructure/buyer-orders-repository";
import type { ShipmentVoucherDependencies } from "@core/src/features/orders/application/read-shipment-voucher";
import { peruVoucherReaders } from "@core/src/features/orders/infrastructure/countries/peru/voucher-readers";
import type { CourierVoucherReader } from "@core/src/features/orders/domain/shipment-voucher";
import type { ReceptionDependencies } from "@core/src/features/orders/application/apply-reception";
import { noteFulfillment, type NoteFulfillmentDependencies } from "@core/src/features/orders/application/note-fulfillment";
import { findAutomaticIssueSince, lockAutomaticIssueSetting, saveAutomaticIssueSince } from "@core/src/features/orders/infrastructure/automatic-issue-setting-repository";
import { mentionsInvoice } from "@core/src/features/orders/infrastructure/reader/stages/intent/invoice-request-words";
import { saveInvoiceRequest, lockInvoiceRequestOrders, deferDocumentRequest, findDocumentRequest, findInvoiceRequestedAt, insertDocumentRequest, isInStoreOrder, listCompaniesWithDueDocuments, listDueDocumentOrderIds, lockDocumentRequest, markDocumentRequestDue, settleDocumentRequest } from "@core/src/features/orders/infrastructure/document-request-repository";
import { changeOrderClosing, getOrderClosing, type OrderClosingAccess } from "@core/src/features/orders/application/order-closing";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";

/**
 * Every write that changes what an order taking has to do marks it due inside the same transaction and publishes `buyer_reply_due` after the
 * commit. An order without a taking writes and publishes nothing; the minute job recovers a lost event.
 */
function touching<Args extends unknown[], Written extends Readonly<{ success: boolean }>>(write: (...args: Args) => Promise<Written>,
  orderIdsOf: (...args: Args) => readonly OrderId[]) {
  return async (...args: Args): Promise<Written> => {
    const written = await write(...args);
    if (!written.success) return written;
    const touched = await touchTakings(orderIdsOf(...args));
    if (!touched.success) return touched as unknown as Written;
    for (const chatId of new Set(touched.data)) {
      const companyId = getCompanyId() as CompanyId;
      await afterTransactionCommit(async () => { await publishBuyerReplyDue({ companyId, chatId }); });
    }
    return written;
  };
}
const first = (orderId: OrderId) => [orderId];
const savePayment = touching(storedSavePayment, (payment) => [payment.orderId]);
const updatePayment = touching(storedUpdatePayment, (payment) => [payment.orderId]);
const saveDelivery = touching(storedSaveDelivery, first);
const saveDispatchSchedule = touching(storedSaveDispatchSchedule, first);
const saveCancellation = touching(storedSaveCancellation, first);
const saveStockDeduction = touching(storedSaveStockDeduction, first);
const saveStockDeductions = touching(storedSaveStockDeductions, (orderIds) => orderIds);
const saveLineDeductions = touching(storedSaveLineDeductions, first);
const saveCheckoutBuyer = touching(storedSaveCheckoutBuyer, ({ orderId }) => [orderId]);
const saveCheckoutConfirmed = touching(storedSaveCheckoutConfirmed, ({ orderId }) => [orderId]);
const saveOrderCustomer = touching(storedSaveOrderCustomer, first);
const saveOrderItemChanges = touching(storedSaveOrderItemChanges, (order) => [order.id]);

const readOrderStock = orderStockReader(findVariantStock);

async function orderTransaction<T, E extends AppError>(callback: () => Promise<Result<T, E>>, deliveryContext?: Readonly<{ orderId: string; userId: string }>, options?: TransactionOptions): Promise<Result<T, E | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  try {
    return await withinTransaction(callback, options);
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_complete_order_transaction", errorCode: "PERSISTENCE_UNAVAILABLE", ...(deliveryContext ? { operation: "set_order_delivery",
      orderId: deliveryContext.orderId, userId: deliveryContext.userId, transactionOutcome: "unknown" } : {}), err: cause }, "unable_to_complete_order_transaction");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to complete order transaction" });
  }
}

const noteFulfillmentDependencies: NoteFulfillmentDependencies = { findAutomaticIssueSince, isInStore: isInStoreOrder, insertDocumentRequest, markDocumentRequestDue,
  publishDocumentDue: (payload) => applicationEventBus().publishEvent("order_document_due", payload), afterCommit: afterTransactionCommit, log, clock: () => new Date() };
const noted = async (input: Parameters<typeof noteFulfillment>[0]) => {
  const result = await noteFulfillment(input, noteFulfillmentDependencies);
  return result.success ? ok<null>(null) : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: result.error.message });
};
// Every path that saves a delivery or a completion goes through these, so none can forget the document request. Only voiding a
// payment keeps the plain `saveCompletion`: it completes nothing.
const saveFulfillmentNoting = (attended: boolean) => touching(async (id: OrderId, companyId: CompanyId, change: Parameters<typeof saveFulfillment>[2]) => {
  const saved = await saveFulfillment(id, companyId, change);
  return saved.success ? noted({ companyId, orderId: id, deliveredNow: change.deliveryStatus === "delivered", completedNow: change.completedAt !== null, attended }) : saved;
}, first);
const saveCompletionNoting = (attended: boolean) => async (id: OrderId, companyId: CompanyId, completedAt: Date) => {
  const saved = await saveCompletion(id, companyId, completedAt);
  return saved.success ? noted({ companyId, orderId: id, deliveredNow: false, completedNow: true, attended }) : saved;
};

const findOrderAggregate = rejectPendingCatalogOrder(findAnyOrderAggregate);
const findOrderAggregateByNumber = rejectPendingCatalogOrder(findAnyOrderAggregateByNumber);
const findOrderForUpdate = rejectPendingCatalogOrder(findAnyOrderForUpdate);
const findSellerCheckoutOrder = rejectPendingCatalogOrder(findCheckoutOrder);

function scopedOrderTransaction<T, E extends AppError>(companyId: string, callback: () => Promise<Result<T, E>>): Promise<Result<T, E | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  return orderTransaction(callback);
}
/** Every transaction that publishes a stock event: lock and statement waits end below Prisma's 5000 ms timer, so a contended listener is a contained timeout, never P2028. */
const producerOptions: TransactionOptions = { lockTimeoutMs: 2000, statementTimeoutMs: 3000 };
function producerTransaction<T, E extends AppError>(companyId: string, callback: () => Promise<Result<T, E>>): Promise<Result<T, E | Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
  return orderTransaction(callback, undefined, producerOptions);
}

/** Serving waiting orders: at most this many candidates and this many milliseconds of work inside a restoration (initial values, adjustable). */
export const WAITING_ORDERS_BATCH_SIZE = 100;
export const WAITING_ORDERS_BUDGET_MS = 500;

function emitStockEvent(event: StockEvent) {
  switch (event.kind) {
    case "deducted": return afterTransactionCommit(() => log.info({ event: "order_stock_deducted", companyId: event.companyId, warehouseId: event.warehouseId, orderId: event.orderId, trigger: event.trigger,
      itemCount: event.itemCount, durationMs: event.durationMs }, "order_stock_deducted"));
    case "waiting": return afterTransactionCommit(() => log.info({ event: "order_stock_waiting", companyId: event.companyId, warehouseId: event.warehouseId, orderId: event.orderId, trigger: event.trigger,
      shortItemCount: event.shortItemCount }, "order_stock_waiting"));
    case "adjusted": return event.returnedUnits + event.deductedUnits + event.pendingLines === 0 ? undefined : afterTransactionCommit(() => log.info({ event: "order_stock_adjusted", companyId: event.companyId, warehouseId: event.warehouseId, orderId: event.orderId, trigger: event.trigger,
      returnedUnits: event.returnedUnits, deductedUnits: event.deductedUnits, pendingLines: event.pendingLines, durationMs: event.durationMs }, "order_stock_adjusted"));
    case "skipped_invalid": return log.error({ event: "stock_deduction_failed", companyId: event.companyId, orderId: event.orderId, trigger: "product_stock_increased",
      stage: "load_order", errorCode: "INVALID_STORED_DATA" }, "stock_deduction_failed");
  }
}

export const deductDueStockDependencies: DeductDueStockDependencies = { loadStockOrders, lockOrdersSkipLocked, lockVariantStock, deductStockBulk, restoreStock: (warehouseId, lines, editor) => restoreStockBulk(warehouseId, lines, { kind: "order_edit", userId: editor }), saveLineDeductions, saveStockDeductions, listWaitingOrderIds,
  limitStatementsToMs: (ms) => setLocalTimeouts({ statementTimeout: `${ms}ms`, lockTimeout: `${ms}ms` }),
  emit: emitStockEvent, waitingOrdersBatchSize: WAITING_ORDERS_BATCH_SIZE, waitingOrdersBudgetMs: WAITING_ORDERS_BUDGET_MS, clock: () => new Date() };

// The registry lives here because every handler belongs to orders; products receives the publisher by injection.
export const stockRegistry: InTransactionRegistry<TransactionEndingError | ContainedFailure> = {
  payment_confirmed: deductDueOrderStock("payment_confirmed", deductDueStockDependencies),
  order_delivery_changed: deductDueOrderStock("order_delivery_changed", deductDueStockDependencies),
  order_edited: deductDueOrderStock("order_edited", deductDueStockDependencies),
  order_stock_deduction_overdue: deductDueOrderStock("order_stock_deduction_overdue", deductDueStockDependencies),
  product_stock_increased: serveWaitingOrders(deductDueStockDependencies),
};

/** Builds the in-transaction publisher; tests pass a registry with a slower or failing handler. */
export const createStockPublisher = (registry: InTransactionRegistry<TransactionEndingError | ContainedFailure>) => createInTransactionPublisher(registry, {
  requireTransaction: requireActiveTransaction,
  withinSavepoint,
  containedOutcome: ((name: string, payload: { companyId: string; orderId?: string }, failure: Parameters<typeof containedDeductionOutcome>[0]) => {
    const contended = ["LOCK_TIMEOUT", "STATEMENT_TIMEOUT", "DEADLOCK"].includes(failure.errorCode);
    // Recovery reports an order once, when it enters quarantine, so it does not log here.
    if (name !== "order_stock_deduction_overdue" && !(name === "product_stock_increased" && contended && failure.errorCode !== "DEADLOCK")) {
      const fields = { companyId: payload.companyId, orderId: payload.orderId, trigger: name, stage: failure.stage, errorCode: failure.errorCode };
      if (contended) log.warn({ event: "stock_deduction_contended", ...fields }, "stock_deduction_contended");
      else log.error({ event: "stock_deduction_failed", ...fields, err: failure.cause }, "stock_deduction_failed");
    }
    return name === "product_stock_increased" ? containedServeOutcome(failure) : containedDeductionOutcome(failure);
  }) as never,
  // The producer rolls back: reported both when a handler returns the ending error and when the savepoint rethrows one.
  onTransactionEnding: (name, payload, error) => {
    const ending = (error as { transactionEnding?: unknown }).transactionEnding === true || classifyPersistenceFailure(error)?.kind === "transaction_ending";
    if (ending) log.warn({ event: "stock_deduction_rolled_back", companyId: payload.companyId, eventName: name, stage: "listener", errorCode: "PERSISTENCE_UNAVAILABLE" }, "stock_deduction_rolled_back");
  },
});
const publishStock = createStockPublisher(stockRegistry);

/** Reported from the outcome once the savepoint has ended, so a rolled-back serving cannot lose it; warn when the budget ran out or serving failed. */
function logServed(companyId: string, warehouseId: WarehouseId, variantCount: number, outcome: ServeOutcome, durationMs: number) {
  afterTransactionCommit(() => log[outcome.budgetExhausted || outcome.failed ? "warn" : "info"]({ event: "waiting_orders_served", companyId, warehouseId, variantCount,
    candidates: outcome.candidates, deducted: outcome.deducted, skippedLocked: outcome.skippedLocked, skippedInvalid: outcome.skippedInvalid,
    budgetExhausted: outcome.budgetExhausted, ...(outcome.failed ? { stage: outcome.failed.stage, errorCode: outcome.failed.errorCode } : {}), durationMs }, "waiting_orders_served"));
}

export const publishStockEvent: typeof publishStock = (async (name: Parameters<typeof publishStock>[0], payload: Parameters<typeof publishStock>[1]) => {
  const started = performance.now();
  const result = await publishStock(name, payload);
  if (name === "product_stock_increased" && result.success)
    logServed(payload.companyId, (payload as { warehouseId: WarehouseId }).warehouseId, (payload as { variantIds: readonly unknown[] }).variantIds.length, result.data as ServeOutcome, Math.round(performance.now() - started));
  return result;
}) as typeof publishStock;

// --- Recovery of due orders that stayed undeducted (worker only) ---
const recoveryTransaction: TransactionOptions = { timeout: 3000, lockTimeoutMs: 1000, statementTimeoutMs: 1000 };
const quarantinedUntil = new Map<OrderId, number>();
const quarantineMs = STOCK_DEDUCTION_FAILURE_QUARANTINE_MINUTES * 60_000;
const unavailable = (message: string) => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message });
const waitFor = (ms: number, signal: AbortSignal) => new Promise<"elapsed" | "aborted">((resolve) => {
  if (signal.aborted) return resolve("aborted");
  const done = () => { clearTimeout(timer); signal.removeEventListener("abort", onAbort); };
  const onAbort = () => { done(); resolve("aborted"); };
  const timer = setTimeout(() => { done(); resolve("elapsed"); }, ms);
  signal.addEventListener("abort", onAbort, { once: true });
});
let recoveryPassSequence = 0;

export const recoveryDependencies: RecoverDueStockDeductionsDependencies = {
  listCompaniesWithOverdueStockDeductions,
  listOverdueOrderIds: (companyId, limit, exclude) => withTenantIsolation(companyId, () => orderTransaction(() => listOverdueOrderIds(companyId, limit, exclude), undefined, recoveryTransaction)),
  // The order is locked first and skipped when a seller operation holds it, so recovery never waits while holding anything.
  publishOverdueInOwnTransaction: (companyId, orderId) => withTenantIsolation(companyId, () => orderTransaction(async () => {
    const locked = await lockOrdersSkipLocked([orderId], companyId);
    if (!locked.success) return unavailable(locked.error.message);
    if (locked.data.length === 0) return ok<DeductionOutcome>({ kind: "skipped_locked" });
    const published = await publishStockEvent("order_stock_deduction_overdue", { companyId, orderId });
    return published.success ? published : unavailable(published.error.message);
  }, undefined, recoveryTransaction)),
  quarantine: {
    list: (now) => { for (const [id, until] of quarantinedUntil) if (until <= now.getTime()) quarantinedUntil.delete(id); return [...quarantinedUntil.keys()]; },
    add: (id, now) => { const fresh = (quarantinedUntil.get(id) ?? 0) <= now.getTime(); quarantinedUntil.set(id, now.getTime() + quarantineMs); return fresh; },
  },
  wait: waitFor,
  passSequence: () => recoveryPassSequence++,
  log: (level, event, fields) => log[level]({ event, ...fields }, event),
  passOffsetsMs: STOCK_DEDUCTION_RECOVERY_PASS_OFFSETS_MS, lastPassStartMs: STOCK_DEDUCTION_RECOVERY_LAST_PASS_START_MS,
  passBudget: STOCK_DEDUCTION_RECOVERY_PASS_BUDGET, clock: () => new Date(),
};

/** The scheduled job: one run per minute, up to three passes. A failed company listing fails the run; the next minute is its retry. */
export const recoverStockDeductionsJob: ScheduledJobHandler = async ({ signal }) => {
  const result = await recoverDueStockDeductions(signal, recoveryDependencies);
  return result.success ? ok(undefined) : err({ ...result.error, retryable: false });
};

/** `stockDue` of orders returned after commit (void, reject, ship, deliver, cancel, aggregate reads): one stock read for all the due ones, none when nothing is due. */
async function describeStockDue(found: readonly OrderAggregate[]): Promise<Result<ReadonlyMap<OrderId, StockDue | null>, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> {
  try {
    const described = await describeOrderStockDue(found, { readStock: readOrderStock, inSnapshot: withinReadSnapshot });
    return described.success ? described : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: described.error.message });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_describe_stock_due", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_describe_stock_due");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read stock" });
  }
}

/** The branch and warehouse of an order, or `undefined` when they cannot be read: an order already written is answered without them. */
async function describePlace(orderId: OrderId): Promise<OrderPlace | undefined> {
  const places = await findOrderPlaces([orderId]);
  const found = places.success ? places.data[0] : undefined;
  if (!found) {
    log.warn({ event: "order_place_unavailable", orderId, errorCode: places.success ? "INVALID_STORED_DATA" : places.error.code }, "order_place_unavailable");
    return undefined;
  }
  return { branch: found.branch, warehouse: found.warehouse };
}

/** The warehouses whose units a sale of this person reads: the one of the branch named, or all of theirs while none is chosen. */
async function readSaleScope(branchId: BranchId | null, access: WorkplaceAccess) {
  const workplaces = await branches.loadWorkplaces(access);
  return workplaces.success ? saleStockScope(branchId, workplaces.data) : workplaces;
}

/** The warehouse a new chat order would leave from: the main branch's, wherever the person sells. */
const readNewChatOrderStockScope = () => withMainStock(async ({ scope }) => ok(scope));

/** The warehouse a saved order's lines take their stock from, whoever looks at it; a cancelled order still reads it, since the save is what refuses. */
async function readOrderStockScope(orderId: OrderId, context: OrderAccess) {
  const order = await getOrderAggregate(orderId, context, findOrderAggregate);
  if (!order.success) return order;
  const places = await findOrderPlaces([orderId]);
  if (!places.success) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: places.error.message });
  const warehouseId = places.data[0]?.stockWarehouseId;
  return warehouseId ? ok([warehouseId] satisfies StockScope) : err({ code: "INVALID_STORED_DATA" as const, message: "The order has no warehouse" });
}

/** Stock of these variants with every quantity validated; one unreadable quantity fails the read instead of counting as zero. */
async function readValidStock(warehouseIds: readonly WarehouseId[], variantIds: readonly VariantId[]): Promise<Result<ReadonlyMap<WarehouseId, VariantStock>, ListDispatchQueueError>> {
  const rows = await findVariantStock(warehouseIds, variantIds);
  if (!rows.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: rows.error.message });
  const byWarehouse = new Map<WarehouseId, VariantStock>();
  for (const [warehouseId, quantities] of rows.data) {
    const stock = new Map<VariantId, NonNegativeInteger>();
    for (const [variantId, raw] of quantities) {
      const quantity = parseStockQuantity(raw);
      if (!quantity.success) return err({ code: "INVALID_ORDER", message: "Invalid stored stock quantity" });
      stock.set(variantId, quantity.data);
    }
    byWarehouse.set(warehouseId, stock);
  }
  return ok(byWarehouse);
}

const dispatchQueueDependencies: ListDispatchQueueDependencies = { inSnapshot: withinReadSnapshot, findDispatchCandidates, readStock: readValidStock,
  findAggregatesByIds: (ids, companyId) => findOrderAggregatesByIds(ids, companyId), countOrders: countOrderAggregateRows, maxCandidates: readDispatchQueueMax(process.env) };

/** The dispatch queue of the caller's company in one read snapshot: candidates, stock and the page's orders agree with each other. */
async function readDispatchQueue(input: ListDispatchQueueInput, context: OrderAccess) {
  if (getCompanyId() !== context.companyId) throw new Error("Order company differs from tenant context");
  try {
    const page = await listDispatchQueue(input, context, dispatchQueueDependencies);
    if (!page.success && page.error.code === "QUEUE_TOO_LARGE") log.warn({ event: "dispatch_queue_too_large", companyId: context.companyId, maxCandidates: dispatchQueueDependencies.maxCandidates }, "dispatch_queue_too_large");
    return page;
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_list_dispatch_queue", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_list_dispatch_queue");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read the dispatch queue" });
  }
}

/** Stock due and current-stock shortfall of full orders, in one snapshot with one stock read. */
async function describeOrdersDispatchStock(found: readonly OrderAggregate[]) {
  try {
    return await describeDispatchStock(found, { inSnapshot: withinReadSnapshot, readStock: readOrderStock });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    log.error({ event: "unable_to_describe_dispatch_stock", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_describe_dispatch_stock");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to read stock" });
  }
}

// Selling names no warehouse yet: availability is the main branch's.
const findMainSellableVariants = (ids: Parameters<typeof findSellableVariants>[1]) => withMainStock(({ scope }) => findSellableVariants(scope, ids));
const findMainOfferedVariants = (ids: Parameters<typeof products.findOfferedVariants>[1]) => withMainStock(({ scope }) => products.findOfferedVariants(scope, ids));

/** The warehouse a locked order not yet deducted takes its stock from. */
const findOrderWarehouse: FulfillOrderDependencies["findOrderWarehouse"] = async (id) => {
  const places = await findOrderPlaces([id]);
  if (!places.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: places.error.message });
  const warehouse = places.data[0]?.warehouse;
  return warehouse ? ok(warehouse.id) : err({ code: "INVALID_STORED_DATA", message: "The order has no warehouse" });
};

/** One batched lookup per order; an unreadable stored variant is a persistence failure for the sale. */
const findSellableOrderVariants: CreateOrderDependencies["findVariants"] = async (ids) => {
  const found = await findMainSellableVariants(ids);
  return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE", message: found.error.message });
};
const pendingTransaction: CreateOrderDependencies["transaction"] = scopedOrderTransaction;
const paymentTransaction: RegisterPaymentDependencies["transaction"] = producerTransaction;
/** The companies reads run inside the order's tenant transaction (same connection, RLS); a failed read is a persistence failure for the payment. */
const findPaymentMethodsForPayments: RegisterPaymentDependencies["findPaymentMethodsForPayments"] = async (ids, companyId) => {
  const found = await companyPaymentMethods.findForPayments(companyId, ids);
  return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: found.error.message });
};
const findSingleWalletOfProvider: ConfirmWalletPaymentDependencies["findSingleWalletOfProvider"] = async (provider, companyId) => {
  const found = await companyPaymentMethods.findSingleWalletOfProvider(companyId, provider);
  return found.success ? found : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: found.error.message });
};

/** A listed method nobody found is a business refusal; ids only, never a name. */
function logPaymentMethodNotFound<T, E extends AppError>(result: Result<T, E>, input: Readonly<{ orderId: OrderId; paymentId: PaymentId; source?: "manual" | "buyer_report" }>,
  access: Readonly<{ companyId: CompanyId }>): Result<T, E> {
  if (!result.success && result.error.code === "PAYMENT_METHOD_NOT_FOUND" && "paymentMethodId" in result.error)
    log.warn({ event: "payment_method_not_found", companyId: access.companyId, orderId: input.orderId, paymentId: input.paymentId,
      paymentMethodId: result.error.paymentMethodId, source: input.source ?? "manual" }, "payment_method_not_found");
  return result;
}

/** What `payment_confirmed` says about the payment's method: its kind and whether it carries a method of the list. */
function methodLogFields(order: OrderAggregate, paymentId: PaymentId) {
  const payment = order.payments.find((item) => item.id === paymentId);
  return { paymentKind: payment && payment.status !== "reported" && payment.status !== "rejected" ? payment.method : undefined,
    hasPaymentMethod: payment && payment.status !== "reported" && payment.status !== "rejected" ? payment.paymentMethod !== undefined : false };
}
const reportTransaction: ReportPaymentDependencies["transaction"] = scopedOrderTransaction;
const voidTransaction: VoidPaymentDependencies["transaction"] = scopedOrderTransaction;
const rejectTransaction: RejectPaymentDependencies["transaction"] = scopedOrderTransaction;
const immediateTransaction: RegisterImmediateSaleDependencies["transaction"] = producerTransaction;
const cancellationTransaction: CancelOrderDependencies["transaction"] = scopedOrderTransaction;
const fulfillmentTransaction: FulfillOrderDependencies["transaction"] = scopedOrderTransaction;
type FulfillmentOperation = "ship_order" | "deliver_order" | "update_order_shipping";
/** Shipping and delivering run outside any savepoint, so a failed statement there simply ends its transaction: it answers like any other persistence failure. */
function forFulfillment<A extends unknown[], T>(operation: FulfillmentOperation, call: (...args: A) => Promise<Result<T, TransactionEndingError | ContainedFailure>>, stage: string) {
  return async (...args: A): Promise<Result<T, Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>>> => {
    const result = await call(...args);
    if (result.success) return result;
    const failure = result.error;
    if (failure.code === "PERSISTENCE_UNAVAILABLE") return err(failure);
    log.error({ event: "unable_to_deduct_product_stock", operation, stage, errorCode: failure.errorCode, err: failure.cause }, "unable_to_deduct_product_stock");
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: failure.message });
  };
}

// Shipping and delivering deduct pending stock, so each deduction logs under the operation that asked for it, like set_order_delivery does.
const fulfillmentDependenciesFor = (operation: FulfillmentOperation): FulfillOrderDependencies => ({ transaction: fulfillmentTransaction, findOrderForUpdate,
  saveFulfillment: saveFulfillmentNoting(true), settleUnreviewedChanges, clock: () => new Date(),
  findOrderWarehouse, lockVariantStock: forFulfillment(operation, lockVariantStock, "lock_stock"), deductStockBulk: forFulfillment(operation, deductStockBulk, "deduct_stock"),
  saveStockDeduction: (id, companyId, at, warehouseId) => saveStockDeduction(id, companyId, at, warehouseId, operation) });

export async function setConfiguredOrderDelivery(input: SetDeliveryInput, context: OrderAccess) {
  const started = performance.now();
  const observed: { previous: OrderAggregate | null; after?: DispatchScheduleChange; settingsVersion?: number; courierId?: string; optionId?: string; agencyId?: string; stage: string } = { previous: null, stage: "lock_order" };
  const requestedMethod = input.change.kind === "replace" ? input.change.selection.method : input.change.kind === "amend" ? input.change.amendment.method : undefined;
  const result = await setOrderDelivery(input, context, {
    ...orderDiscountDependencies,
    transaction: (companyId, work) => {
      if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
      return orderTransaction(work, { orderId: input.orderId, userId: context.userId }, producerOptions);
    },
    findOrderForUpdate: async (id, companyId) => {
      const found = await findOrderForUpdate(id, companyId, "set_order_delivery");
      if (found.success) observed.previous = found.data;
      return found;
    },
    resolveRatedDelivery: async (selection, access, currency, expectedPrice) => {
      observed.stage = "resolve_delivery";
      if (selection.method === "agency") observed.agencyId = selection.agencyId; // kept for the rejection log (RATE_UNAVAILABLE never reaches the snapshot)
      const resolved = await resolveRatedShippingCost(selection, { companyId: access.companyId, author: { kind: "seller", userId: access.userId } }, currency, expectedPrice, {
        getStoreSettings: () => deliverySettings.get(access, "set_order_delivery"),
        resolveSelectedDeliveryRate: deliverySettings.resolveSelectedDeliveryRate,
      });
      if (resolved.success) {
        const { delivery } = resolved.data;
        observed.settingsVersion = delivery.method === "store" ? delivery.settingsVersion : delivery.pricing.settingsVersion;
        if (delivery.method !== "store") observed.optionId = delivery.pricing.optionId;
        if (delivery.method === "agency") { observed.courierId = delivery.courier.id; observed.agencyId = delivery.agency.id; }
      }
      return resolved;
    },
    saveDelivery: (id, companyId, change) => { observed.stage = "save_delivery"; observed.after = change; return saveDelivery(id, companyId, change); },
    saveDispatchSchedule: (id, companyId, change) => { observed.stage = "save_dispatch"; observed.after = change; return saveDispatchSchedule(id, companyId, change); },
    readOptionDispatch: (companyId, optionId) => { observed.stage = "read_option_dispatch"; return deliverySettings.readOptionDispatch(companyId, optionId); },
    rememberOrderDetails: (details) => { observed.stage = "remember_customer_details"; return customerCapabilities.rememberOrderDetails(details); },
    publishStockEvent: (payload) => { observed.stage = "deduct_stock"; return publishStockEvent("order_delivery_changed", payload); },
    findVariantStock: readOrderStock,
  });
  const durationMs = Math.round(performance.now() - started);
  if (result.success) {
    const before = observed.previous;
    afterTransactionCommit(() => log.info({ event: "order_delivery_saved", operation: "set_order_delivery", orderId: input.orderId,
      userId: context.userId, authorKind: "seller",
      changeKind: input.change.kind === "amend" ? "amended" : input.change.kind === "day" ? "day_changed" : before?.delivery ? "replaced" : "assigned",
      dispatchDayChange: before ? dispatchDayChange(before, observed.after ?? before) : undefined, transitDays: observed.after ? observed.after.deliveryTransitDays : before?.deliveryTransitDays,
      courierId: observed.courierId, optionId: observed.optionId, agencyId: observed.agencyId, previousDeliveryMethod: before?.delivery?.method, deliveryMethod: result.data.order.delivery?.method, settingsVersion: observed.settingsVersion,
      totalChanged: before?.total.amount !== result.data.order.total.amount,
      stockDeductionRequired: !before?.stockDeducted && result.data.order.stockDeducted, stockDeducted: result.data.order.stockDeducted,
      transactionOutcome: "committed", durationMs }, "Order delivery saved"));
  } else if (!["ORDER_NOT_FOUND", "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA", "INVALID_ORDER", "CURRENCY_MISMATCH"].includes(result.error.code)) {
    log.debug({ event: "order_delivery_rejected", operation: "set_order_delivery", orderId: input.orderId, userId: context.userId,
      courierId: observed.courierId, optionId: observed.optionId, agencyId: observed.agencyId, deliveryMethod: requestedMethod, settingsVersion: observed.settingsVersion, deliveryStatus: observed.previous?.deliveryStatus, cancelled: observed.previous?.cancelled,
      errorCode: result.error.code, stage: observed.stage,
      ...(result.error.code === "DELIVERY_UNAVAILABLE" ? { reason: result.error.reason } : {}) }, "Order delivery rejected");
  }
  return result;
}

/** The rule's rejection is a business outcome, logged without amounts or balances. */
function logExceededBalance<T, E extends AppError>(result: Result<T, E>, operation: "confirm" | "create_order",
  input: Readonly<{ paymentId: PaymentId; source?: "manual" | "buyer_report" }>, access: Readonly<{ userId: UserId }>): Result<T, E> {
  if (!result.success && result.error.code === "PAYMENT_EXCEEDS_BALANCE") log.info({ event: "payment_exceeds_balance", operation, paymentId: input.paymentId,
    source: input.source ?? "manual", userId: access.userId, errorCode: result.error.code }, "payment_exceeds_balance");
  return result;
}

/** Customer events of a new order: the resolution is logged once the order committed, a failed write when it happens. Never the name, phone or document. */
function reportNewOrderCustomer(event: CreateCustomerEvent) {
  const companyId = getCompanyId();
  if (event.kind === "write_failed") {
    log.error({ event: "customer_write_failed", companyId, orderNumber: event.orderNumber, operation: event.operation, errorCode: event.errorCode }, "customer_write_failed");
    return;
  }
  afterTransactionCommit(() => log.info({ event: "customer_resolved", companyId, orderNumber: event.orderNumber, customerId: event.customerId,
    outcome: event.outcome, source: event.source }, "customer_resolved"));
}
const mainBranchId = async (companyId: CompanyId, stage: string) => map(await branches.mainBranch(companyId, stage), (branch) => branch.id);

/** Joins the creation's transaction. A catalog order and a WhatsApp one have no person, so they take the main branch too. */
const resolveSaleBranch: CreateOrderDependencies["resolveSaleBranch"] = async (place: SalePlace, access) => {
  if (place.kind === "register") return ok(place.branchId);
  if (place.kind === "main") return mainBranchId(access.companyId, "create_order");
  const workplaces = await branches.loadWorkplaces({ companyId: access.companyId, userId: access.userId, permissions: place.permissions, features: place.features });
  if (!workplaces.success) return workplaces;
  return map(saleBranch(place.branchId, workplaces.data), (branch) => branch.id);
};

const newOrderCustomerDependencies = { findCustomerForOrder: customers.findCustomerForOrder, settleTypedCustomer: customers.settleTypedCustomer,
  rememberOrderDetails: customers.rememberOrderDetails, reportCustomer: reportNewOrderCustomer };

export async function createConfiguredOrder(input: CreateCompleteOrderInput, context: OrderAccess) {
  const result = await createCompleteOrder(input, context, {
    ...orderDiscountDependencies,
    transaction: producerTransaction,
    create: orders.create,
    setDelivery: (delivery, access) => setConfiguredOrderDelivery(delivery, access),
    findPaymentMethodsForPayments,
    recordPayment: async (payment, access) => logExceededBalance(await recordPayment(payment, access, {
      findOrderForUpdate, savePayment, updatePayment, saveCompletion: saveCompletionNoting(true), settleUnreviewedChanges, publishPaymentConfirmed: (payload) => publishStockEvent("payment_confirmed", payload), findVariantStock: readOrderStock, clock: () => new Date() }),
      "create_order", payment, access),
    ship: orders.ship,
    deliver: orders.deliver,
  });
  if (!result.success && result.error.code === "PAYMENT_METHOD_NOT_FOUND" && "paymentMethodId" in result.error) {
    const missing = result.error.paymentMethodId;
    const payment = input.payments?.find((item) => item.choice.kind === "listed" && item.choice.paymentMethodId === missing);
    if (payment) logPaymentMethodNotFound(result, { orderId: input.id, paymentId: payment.paymentId, source: "manual" }, context);
  }
  return result;
}

/** The customer capabilities of a confirmation join its transaction; a customer or contact failure reads as the checkout's own persistence failure. */
const checkoutFailure = (message: string): CheckoutError => ({ code: "PERSISTENCE_UNAVAILABLE", message });
function asCheckoutResult<T>(result: Result<T, AppError>): Result<T, CheckoutError> {
  return result.success ? result : err(checkoutFailure(result.error.message));
}
export const checkoutCustomerDependencies: CheckoutCustomerDependencies = {
  findOrderContact: findCheckoutContact,
  lockContact: async (contactId) => asCheckoutResult(await lockContact(contactId)),
  settleCheckoutCustomer: async (input) => asCheckoutResult(await settleCheckoutCustomer(input)),
  setOrderCustomer: saveCheckoutCustomer,
  moveContactToCustomer: async (input) => asCheckoutResult(await moveContactToCustomer(input)),
  saveOrderBilling: saveCheckoutBilling,
  rememberOrderDetails: async (details) => asCheckoutResult(await rememberOrderDetails(details)),
  // A favorite that is not a current method of the company never stops a purchase: the buyer cannot fix a hidden field.
  setFavoritePaymentMethod: async (input) => {
    const set = await customerCapabilities.setFavoritePaymentMethod(input);
    if (set.success) return ok({ applied: true });
    if (set.error.code !== "PAYMENT_METHOD_NOT_FOUND") return err(checkoutFailure(set.error.message));
    log.warn({ event: "checkout_favorite_payment_method_ignored", customerId: input.customerId, paymentMethodId: input.paymentMethodId }, "checkout_favorite_payment_method_ignored");
    return ok({ applied: false });
  },
};
const checkoutDependencies: CheckoutDependencies = { ...orderDiscountDependencies, transaction: producerTransaction,
  findOrder: findCheckoutOrder, findOrderForUpdate: findAnyCheckoutOrderForUpdate,
  saveBuyer: saveCheckoutBuyer, saveConfirmed: saveCheckoutConfirmed, ...checkoutCustomerDependencies,
};

// Built on use: loading the module reads no repository.
const saveTakenDetailsDependencies = (): SaveTakenDetailsDependencies => ({ ...orderDiscountDependencies, transaction: producerTransaction,
  findOrderContact: findCheckoutContact, lockContact: checkoutCustomerDependencies.lockContact, findOrderForUpdate: findAnyCheckoutOrderForUpdate,
  saveBuyer: saveCheckoutBuyer, saveDelivery, publishStockEvent: (payload) => publishStockEvent("order_delivery_changed", payload), findVariantStock: readOrderStock,
  getStoreSettings: (companyId) => deliverySettings.getForCompany(companyId), resolveSelectedDeliveryRate: (input) => deliverySettings.resolveSelectedDeliveryRate(input) });

/** The stock of a paid order, as its detail says it: a deducted one with no unit pending is ready. */
async function describeTakenStock(order: OrderAggregate): Promise<Result<TakenOrderStock, ReadTakenOrderError>> {
  const described = await describeStockDue([order]);
  if (!described.success) return described;
  const due = described.data.get(order.id);
  if (!due) return ok({ kind: "ready" });
  if (due.kind === "deducting") return ok({ kind: "deducting" });
  const products = await findProductIdsOfVariants(due.shortItems.map(({ variantId }) => variantId));
  return products.success ? ok({ kind: "short", productIds: [...new Set(products.data.values())] }) : products;
}

/**
 * What the order taking of a chat does with its order. Each runs for the company of its access; `registerTakenCapture` joins the transaction of the
 * caller, the rest open their own.
 */
export const takenOrders = {
  saveTakenDetails: async (input: SaveTakenDetailsInput, access: CheckoutAccess) => {
    const result = await withTenantIsolation(access.companyId, () => saveTakenDetails(input, access, saveTakenDetailsDependencies()));
    const ids = { companyId: access.companyId, orderId: access.orderId };
    if (result.success) log.info({ event: "order_taking_details_saved", ...ids, hasBuyer: input.buyer !== null,
      deliveryMethod: input.delivery?.selection.method ?? null, confirmed: false, reportsPublished: 0 }, "order_taking_details_saved");
    else log.warn({ event: "order_taking_details_refused", ...ids, errorCode: result.error.code }, "order_taking_details_refused");
    return result;
  },
  completeTakenOrder: async (access: CheckoutAccess) => {
    // Its events are published after its own commit.
    requireNoActiveTransaction();
    const result = await withTenantIsolation(access.companyId, () => completeTakenOrder(access, { transaction: producerTransaction,
      findOrderForUpdate: findAnyCheckoutOrderForUpdate, saveEnabled: saveCheckoutEnabled, saveConfirmed: saveCheckoutConfirmed,
      publishPaymentReported: (payload) => applicationEventBus().publishEvent("payment_reported", payload), clock: () => new Date() }));
    if (!result.success) log.warn({ event: "order_taking_details_refused", companyId: access.companyId, orderId: access.orderId, errorCode: result.error.code },
      "order_taking_details_refused");
    if (result.success && (result.data.confirmed || result.data.reportsPublished > 0)) log.info({ event: "order_taking_details_saved",
      companyId: access.companyId, orderId: access.orderId, hasBuyer: false, deliveryMethod: null, ...result.data }, "order_taking_details_saved");
    return result;
  },
  registerTakenCapture: (input: RegisterTakenCaptureInput, access: Readonly<{ companyId: CompanyId }>) =>
    registerTakenCapture(input, access, { findOrderForUpdate, savePayment, clock: () => new Date() }),
  readTakenOrder: (orderId: OrderId, access: Readonly<{ companyId: CompanyId }>) =>
    withTenantIsolation(access.companyId, () => readTakenOrder(orderId, access, { findOrder: findOrderAggregate, describeStock: describeTakenStock })),
  moveDispatchDay: (access: CheckoutAccess, from: DispatchDate, to: DispatchDate) => withTenantIsolation(access.companyId, () => moveDispatchDay(access, from, to, {
    transaction: producerTransaction, findOrderForUpdate: findAnyCheckoutOrderForUpdate, saveDispatchSchedule })),
};

/** The customer events of a confirmation, logged once it committed. They carry `orderNumber`, never `orderId`: the id is the checkout's access credential. */
function logCheckoutCustomer(companyId: string, orderNumber: number, outcome: CheckoutCustomerOutcome | null) {
  if (!outcome) return;
  log.info({ event: "customer_resolved", companyId, orderNumber, customerId: outcome.customerId, outcome: outcome.outcome, source: "checkout" }, "customer_resolved");
  if (outcome.written.length > 0) log.info({ event: "customer_identity_updated", companyId, orderNumber, customerId: outcome.customerId, written: outcome.written, source: "checkout" }, "customer_identity_updated");
  if (outcome.phoneTaken) log.info({ event: "customer_checkout_phone_taken", companyId, orderNumber, customerId: outcome.customerId }, "customer_checkout_phone_taken");
  if (outcome.contactMove) log.info({ event: "customer_contact_moved", companyId, orderNumber, contactId: outcome.contactMove.contactId,
    fromCustomerId: outcome.contactMove.from, toCustomerId: outcome.contactMove.to, moved: outcome.contactMove.moved }, "customer_contact_moved");
}
function logCheckoutCustomerFailure(companyId: string, error: Readonly<{ code: string; customerWrite?: CheckoutError["customerWrite"] }>) {
  if (error.customerWrite) log.error({ event: "customer_write_failed", companyId, orderNumber: error.customerWrite.orderNumber, operation: error.customerWrite.step, errorCode: error.code }, "customer_write_failed");
}
/** Photos are decorative: the failure is logged here, where it is known, and the use case falls back to markers. */
async function findItemPhotos(variantIds: readonly VariantId[]): Promise<Result<ReadonlyMap<VariantId, string>, CheckoutPhotoError>> {
  const photos = await products.findVariantPhotos(variantIds);
  if (photos.success) return photos;
  log.error({ event: "order_checkout_photos_unavailable", companyId: getCompanyId(), errorCode: photos.error.code, variantCount: variantIds.length }, "order_checkout_photos_unavailable");
  return err({ code: "PHOTOS_UNAVAILABLE" as const, message: "Unable to read product photos" });
}
const getCheckoutDependencies: GetOrderCheckoutDependencies = { findOrder: findCheckoutOrder, findItemPhotos };
/** For callers that only need the checkout state: no photo lookup, so nothing is queried or logged about photos. */
const getCheckoutViewDependencies: GetOrderCheckoutDependencies = { findOrder: findCheckoutOrder, findItemPhotos: async () => ok(new Map()) };
async function readCheckout(access: CheckoutAccess, deps: GetOrderCheckoutDependencies) {
  bindRequestOperation({ operation: "get_checkout" });
  const result = await withTenantIsolation(access.companyId, () => getOrderCheckout(access, deps));
  if (!result.success) rejectedCheckout(result.error);
  else bindRequestOperation({ outcome: result.data.checkout.state.kind, orderNumber: result.data.checkout.number });
  return result;
}
function rejectedCheckout(error: CheckoutError) {
  const outcomes = { CHECKOUT_UNAVAILABLE: "unavailable", ORDER_CANCELLED: "cancelled", INVALID_BUYER: "invalid_input",
    TOTAL_CHANGED: "total_changed", INVALID_CHECKOUT: "technical_failure", PERSISTENCE_UNAVAILABLE: "technical_failure",
    DELIVERY_METHOD_DISABLED: "invalid_input", DELIVERY_LOCKED: "invalid_input", INVALID_DELIVERY: "invalid_input" } as const;
  bindRequestOperation({ outcome: outcomes[error.code] });
}

/** The buyer's company is the brand host's: the order is read by id under that tenant, so another company's order is simply not found. */
export async function resolveBuyerAccess(id: string, hostCompanyId: CompanyId) {
  if (!z.uuid().safeParse(id).success) return err({ code: "INVALID_ORDER" as const, message: "Invalid order ID" });
  const found = await withTenantIsolation(hostCompanyId, () => orderExists(id));
  return found.success ? found.data ? { success: true as const, data: { kind: "buyer" as const, companyId: hostCompanyId, orderId: id as OrderId } }
    : err({ code: "ORDER_NOT_FOUND" as const, message: "Order not found" }) : found;
}

function receiptImageId(payment: OrderAggregate["payments"][number]) {
  if (payment.status === "reported") return payment.data.receiptImageId;
  if (payment.status === "rejected") return payment.data.report.receiptImageId;
  return payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.receiptImageId : null;
}

function reportedAt(payment: OrderAggregate["payments"][number]) {
  if (payment.status === "reported") return payment.data.reportedAt;
  if (payment.status === "rejected") return payment.data.report.reportedAt;
  return payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.reportedAt : null;
}

function rejectedReport(order: OrderAggregate): BuyerPaymentView["rejectedReport"] {
  const rejected = orderStateMachine.rejectionAwaitingNewReport(order);
  return rejected ? { reason: rejected.data.reason } : null;
}

/** A private design's fixed payment step: the method its customers see on their first checkout and the one their confirmation makes their «Pago favorito». */
type FixedCheckoutPayments = Readonly<{ firstTimeMethodId: string; favoriteMethodId: string }>;

/**
 * The one method a private design shows: on the customer's first checkout the first-time method, afterwards their «Pago favorito» (or the first-time method while they have none).
 * Every visible method when that one is no longer a current wallet or transfer, so a deleted method never leaves the buyer without a way to pay.
 */
async function offeredForCheckout(orderId: OrderId, companyId: CompanyId, fixed: FixedCheckoutPayments | undefined) {
  if (!fixed) return companyPaymentMethods.offeredToBuyers(companyId);
  const choice = await findCheckoutPaymentChoice(orderId, companyId);
  if (!choice.success) return choice;
  const target = choice.data?.earlierCheckout ? choice.data.favoritePaymentMethodId ?? fixed.firstTimeMethodId : fixed.firstTimeMethodId;
  const named = await companyPaymentMethods.offeredByIds(companyId, [target]);
  if (!named.success || named.data.length > 0) return named;
  log.warn({ event: "checkout_fixed_payment_method_missing", orderId }, "Fixed checkout payment method is not current; offering every visible method");
  return companyPaymentMethods.offeredToBuyers(companyId);
}

export async function getBuyerPaymentView(id: string, hostCompanyId: CompanyId, fixed?: FixedCheckoutPayments) {
  if (!z.uuid().safeParse(id).success) return err({ code: "INVALID_ORDER" as const, message: "Invalid order ID" });
  const access = { data: { companyId: hostCompanyId, orderId: id as OrderId } };
  return withTenantIsolation(access.data.companyId, async () => {
    const [found, offered] = await Promise.all([
      // A pending catalog order is not found here either: payment starts only after the buyer confirms.
      findOrderAggregate(access.data.orderId, access.data.companyId), offeredForCheckout(access.data.orderId, access.data.companyId, fixed),
    ]);
    if (!found.success) return found;
    if (!found.data) return err({ code: "ORDER_NOT_FOUND" as const, message: "Order not found" });
    const allowed = canAccessBuyerPayment(found.data);
    if (!allowed.success) return allowed;
    if (!offered.success) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Payment methods unavailable" });
    const summary = orderStateMachine.getPaymentSummary(found.data);
    if (!summary.success) return summary;
    const imageIds = found.data.payments.map(receiptImageId).filter((value): value is NonNullable<typeof value> => value !== null);
    const resolved = await resolvePublicImages(imageIds);
    if (!resolved.success) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Image unavailable" });
    const images = new Map(resolved.data.images.map((image) => [image.id, image.url]));
    const availability = "available" as const;
    // `offeredToBuyers` already left out a wallet whose QR url does not resolve: a missing image never fails the whole view.
    const methods: BuyerPaymentView["methods"] = offered.data.map((item) => item.method === "bank_transfer"
      ? { id: item.id, name: item.name, method: item.method, bank: item.bank, holder: item.holder, accountNumber: item.accountNumber, cci: item.cci, imageUrl: item.imageUrl }
      : { id: item.id, name: item.name, method: item.method, provider: item.provider, holder: item.holder, ...(item.phone ? { phone: item.phone } : {}), imageUrl: item.imageUrl });
    const view: BuyerPaymentView = { orderId: found.data.id, total: found.data.total, deliveryCharge: found.data.deliveryCharge, availability,
      paidAmount: summary.data.paidAmount, balanceDue: summary.data.balanceDue, paymentStatus: summary.data.status,
      methods,
      payments: found.data.payments.map((payment) => { const imageId = receiptImageId(payment);
        return { id: payment.id, status: payment.status, amount: payment.amount,
          receiptImageUrl: imageId ? images.get(imageId) ?? null : null, rejectionReason: payment.status === "rejected" ? payment.data.reason : null,
          reportedAt: reportedAt(payment)?.toISOString() ?? null }; }),
      rejectedReport: rejectedReport(found.data) };
    return { success: true as const, data: view };
  });
}

export const deleteCompanyCatalogOrderBatch: DeleteExpiredCatalogOrdersDependencies["deleteExpiredCatalogOrders"] = (companyId, cutoff, limit) =>
  withTenantIsolation(companyId, () => scopedOrderTransaction(companyId, () => deleteCompanyExpiredCatalogOrders(companyId, cutoff, limit)));

/** Worker sweep: each company's batch runs in its own transaction under RLS; an unexpected error fails only that company. */
export function deleteConfiguredExpiredCatalogOrders(input: DeleteExpiredCatalogOrdersInput, deleteBatch = deleteCompanyCatalogOrderBatch) {
  return deleteExpiredCatalogOrders(input, { listCompaniesWithExpiredCatalogOrders,
    deleteExpiredCatalogOrders: async (companyId, cutoff, limit) => {
      try {
        return await deleteBatch(companyId, cutoff, limit);
      } catch (cause) {
        log.error({ event: "unable_to_delete_catalog_orders", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to delete catalog orders");
        return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to delete catalog orders" });
      }
    } });
}

/** Worker sweep: each company's batch runs in its own transaction under RLS; an unexpected error fails only that company. */
export function deleteConfiguredExpiredMessageTraces(input: DeleteExpiredMessageTracesInput) {
  const dependencies: DeleteExpiredMessageTracesDependencies = { listCompaniesWithExpiredMessageTraces,
    deleteExpiredMessageTraces: async (companyId, cutoff, limit) => {
      try {
        return await withTenantIsolation(companyId, () => withinTransaction(() => deleteCompanyExpiredMessageTraces(companyId, cutoff, limit)));
      } catch (cause) {
        log.error({ event: "unable_to_delete_message_traces", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to delete message traces");
        return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to delete message traces" });
      }
    } };
  return deleteExpiredMessageTraces(input, dependencies);
}

/** Worker sweep of the 90-day screenshot cases: each company's batch runs in its own transaction under RLS, like the traces. */
export function deleteConfiguredExpiredScreenshotCases(input: Omit<DeleteExpiredScreenshotCasesInput, "batchSize"> & { batchSize?: number }) {
  const dependencies: DeleteExpiredScreenshotCasesDependencies = { listCompaniesWithExpiredScreenshotCases,
    deleteExpiredScreenshotCases: async (companyId, cutoff, limit) => {
      try {
        return await withTenantIsolation(companyId, () => withinTransaction(() => deleteCompanyExpiredScreenshotCases(companyId, cutoff, limit)));
      } catch (cause) {
        log.error({ event: "unable_to_delete_screenshot_cases", companyId, errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "Unable to delete screenshot cases");
        return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to delete screenshot cases" });
      }
    } };
  return deleteExpiredScreenshotCases({ cutoff: input.cutoff, batchSize: input.batchSize ?? screenshotCaseSettings.deleteBatch }, dependencies);
}

/** The cases CLI: counts for one company or for all, through the definer aggregate, with the verdict report's statement timeout read at call time. */
export function reportConfiguredScreenshotCases(input: ReportScreenshotCasesInput) {
  const timeoutMs = readVerdictReportTimeoutMs(process.env);
  return reportScreenshotCases(input, { countScreenshotCases: (since, until, companyId) => countScreenshotCases(since, until, companyId, timeoutMs) });
}

/** The right product of corrected cases: edit and review both write their lines through `writeItemsEdit`, which calls this under the order lock. */
const markCorrectedCasesOfEdit = (before: OrderAggregate, addedVariantIds: readonly VariantId[]) => markCorrectedCases(before, addedVariantIds, { findProductIdsOfVariants, recordCorrectedProduct });

/** The trace CLI: the audit row and the reads share one tenant transaction, so a failed audit reads nothing. */
export function readMessageTraces(companyId: CompanyId, audit: TraceReadAudit) {
  return withTenantIsolation(companyId, () => withinTransaction(() => readAuditedMessageTraces(audit)));
}

/** The checkout link on the brand host of `subdomain`, which the caller already holds; no query. */
const checkoutUrlFor = (subdomain: CatalogSubdomain | null, orderId: OrderId) =>
  buildCheckoutUrl(storefrontConfig.baseUrl, subdomain, orderId);

/** The same link for the company's current subdomain, read here for callers that do not have it at hand. */
async function checkoutUrl(companyId: CompanyId, orderId: OrderId): Promise<Result<string, CheckoutUrlError | { code: "PERSISTENCE_UNAVAILABLE"; message: string }>> {
  const stored = await withTenantIsolation(companyId, () => readCatalogSettings(companyId));
  if (!stored.success) return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: stored.error.message });
  return checkoutUrlFor(stored.data?.subdomain ?? null, orderId);
}

async function createConfiguredCatalogOrder(input: CreateCatalogOrderInput, access: CatalogOrderAccess): Promise<Result<OrderAggregate, CreateCatalogOrderError>> {
  requireNoActiveTransaction();
  let inserted = false;
  const result = await withTenantIsolation(access.companyId, () => createCatalogOrder(input, access, {
    ...orderDiscountDependencies,
    transaction: scopedOrderTransaction,
    findOrder: async (id) => {
      const found = await findAnyOrderAggregate(id, access.companyId, "create_catalog_order");
      if (found.success) return found;
      return err({ code: found.error.code === "PERSISTENCE_UNAVAILABLE" ? found.error.code : "INVALID_STORED_DATA" as const, message: found.error.message });
    },
    findOfferedVariants: findMainOfferedVariants,
    mainBranchId: (companyId) => mainBranchId(companyId, "create_catalog_order"),
    allocateNumber: allocateOrderNumber,
    saveCatalogOrder: async (order) => {
      const saved = await savePendingOrder(order);
      if (saved.success) { inserted = true; return saved; }
      if (saved.error.code === "ORDER_ALREADY_EXISTS") return err({ code: "ORDER_ID_CONFLICT" as const, message: saved.error.message });
      // Deleted after the sellable read: the buyer fixes the line like any other unavailable one.
      if (saved.error.code === "VARIANT_NOT_FOUND") return err({ code: "LINES_UNAVAILABLE" as const, message: "Some cart lines are not available",
        issues: [{ variantId: saved.error.variantId as VariantId, reason: "unavailable" as const }] });
      log.error({ event: "unable_to_save_catalog_order", companyId: access.companyId, errorCode: saved.error.code }, "unable_to_save_catalog_order");
      return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: saved.error.message });
    },
    newItemId: () => randomUUID() as OrderItemId,
    clock: () => new Date(),
  }));
  if (result.success && inserted) log.info({ event: "catalog_order_created", companyId: access.companyId, orderNumber: result.data.number,
    linesCount: result.data.items.length, ...discountCounts(result.data) }, "Catalog order created");
  return result;
}

/** The chat path knows only retryable persistence failures: a variant deleted before the insert is retried, as the next scan no longer finds it. */
export const saveChatItemChanges = async (order: OrderAggregate, changes: OrderItemChanges): Promise<Result<null, Persistence>> => {
  const saved = await saveOrderItemChanges(order, changes);
  if (saved.success) return saved;
  return err({ code: "PERSISTENCE_UNAVAILABLE", message: saved.error.message });
};

const conflictCodes = ["ORDER_CHANGED", "DELIVERY_LOCKED", "ORDER_CANCELLED"];
const failureCodes = ["PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA", "SERVICE_UNAVAILABLE"];

/** The stage an edit stopped at: the use case's own checks are told apart by their error code, the others by the last capability the composition saw. */
function editStage(code: string, observed: string): string {
  if (code === "ORDER_CHANGED") return "check_revisions";
  if (code === "DELIVERY_LOCKED" || code === "ORDER_CANCELLED") return "check_locks";
  if (code === "CUSTOMER_REQUIRED") return "check_customer";
  if (code === "VARIANT_NOT_FOUND") return "resolve_variants";
  if (code === "INVALID_ORDER" || code === "CURRENCY_MISMATCH") return "check_applied"; // refused while applying the parts in memory, whatever capability ran before
  if (["TOTAL_CHANGED", "RATE_UNAVAILABLE", "DELIVERY_UNAVAILABLE", "DELIVERY_METHOD_DISABLED"].includes(code)) return "resolve_delivery";
  return observed;
}

/** The customer capabilities of an edit, joined to its transaction. A contact that vanished is a persistence failure: the contact lock is only a guard. */
export const editCustomerDependencies = {
  findOrderContact: (id: OrderId, companyId: CompanyId) => findOrderContactOf(id, companyId),
  lockContact: async (contactId: string) => {
    const locked = await lockContact(contactId);
    return locked.success ? locked : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: locked.error.message });
  },
  ensureCustomerForContact: async (contactId: string) => {
    const ensured = await ensureCustomerForContact(contactId);
    return ensured.success ? ok({ customerId: ensured.data.customerId as CustomerId }) : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: ensured.error.message });
  },
  findCustomerForOrder: customerCapabilities.findCustomerForOrder,
  settleTypedCustomer: customerCapabilities.settleTypedCustomer,
  correctCustomer: customerCapabilities.correctCustomer,
  setOrderCustomer: (id: OrderId, companyId: CompanyId, customerId: CustomerId | null) => setOrderCustomerLink(id, companyId, customerId),
  moveContactToCustomer: contactCapabilities.moveContactToCustomer,
  rememberOrderDetails: customerCapabilities.rememberOrderDetails,
  setFavoritePaymentMethod: customerCapabilities.setFavoritePaymentMethod,
} satisfies Partial<EditOrderDependencies>;

/** The customer events of a saved edit, logged after the commit. Names, phones and documents are never logged. */
function logCustomerEvents(companyId: CompanyId, order: OrderAggregate, events: readonly CustomerEditEvent[]) {
  const source = "edit_order";
  for (const event of events) {
    afterTransactionCommit(() => {
      if (event.kind === "assigned") log.info({ event: "order_customer_assigned", companyId, orderId: order.id, fromCustomerId: event.fromCustomerId, toCustomerId: event.toCustomerId, target: event.target }, "order_customer_assigned");
      else if (event.kind === "resolved") log.info({ event: "customer_resolved", companyId, orderNumber: order.number, customerId: event.customerId, outcome: event.outcome, source }, "customer_resolved");
      else if (event.kind === "identity_updated") log.info({ event: "customer_identity_updated", companyId, orderNumber: order.number, customerId: event.customerId, written: event.written, source }, "customer_identity_updated");
      else if (event.kind === "favorite_payment_method_set") log.info({ event: "customer_favorite_payment_method_set", companyId, orderNumber: order.number, customerId: event.customerId, cleared: event.cleared, source }, "customer_favorite_payment_method_set");
      else log.info({ event: "customer_contact_moved", companyId, orderNumber: order.number, contactId: event.contactId, fromCustomerId: event.fromCustomerId, toCustomerId: event.toCustomerId, moved: event.moved }, "customer_contact_moved");
    });
  }
}

export async function editConfiguredOrder(input: EditOrderInput, access: SellingAccess) {
  const started = performance.now();
  const observed: { previous: OrderAggregate | null; changes: OrderItemChanges | null; stage: string; lockWaitMs: number; saveItemsMs: number; deductStockMs: number } =
    { previous: null, changes: null, stage: "lock_order", lockWaitMs: 0, saveItemsMs: 0, deductStockMs: 0 };
  const timed = async <T,>(call: () => Promise<T>, record: (ms: number) => void): Promise<T> => {
    const begun = performance.now();
    try { return await call(); } finally { record(Math.round(performance.now() - begun)); }
  };
  const result = await editOrder(input, access, {
    ...orderDiscountDependencies,
    transaction: (companyId, work) => {
      if (getCompanyId() !== companyId) throw new Error("Order company differs from tenant context");
      return orderTransaction(work, { orderId: input.orderId, userId: access.userId }, producerOptions);
    },
    findOrderForUpdate: async (id, companyId) => {
      observed.stage = "lock_order";
      const found = await timed(() => findOrderForUpdate(id, companyId, "edit_order"), (ms) => { observed.lockWaitMs = ms; });
      if (found.success) observed.previous = found.data;
      return found;
    },
    findSellableVariants: (ids) => { observed.stage = "resolve_variants"; return findMainSellableVariants(ids); },
    findOfferedVariants: (ids) => { observed.stage = "resolve_variants"; return findMainOfferedVariants(ids); },
    findAddition: (id, companyId, additionId) => { observed.stage = "find_addition"; return findOrderAddition(id, companyId, additionId); },
    saveAddition: (id, companyId, itemId, additionId) => { observed.stage = "save_items"; return saveOrderAddition(id, companyId, itemId, additionId); },
    findVariantPricing: (ids) => { observed.stage = "resolve_variants"; return findVariantPricing(ids); },
    findProductIdsOfVariants: (ids) => { observed.stage = "resolve_variants"; return findProductIdsOfVariants(ids); },
    resolveRatedDelivery: async (selection, context, currency, expectedPrice) => {
      observed.stage = "resolve_delivery";
      return resolveRatedShippingCost(selection, { companyId: context.companyId, author: { kind: "seller", userId: context.userId } }, currency, expectedPrice, {
        getStoreSettings: () => deliverySettings.get(context, "edit_order"),
        resolveSelectedDeliveryRate: deliverySettings.resolveSelectedDeliveryRate,
      });
    },
    saveItemChanges: async (order, changes) => {
      observed.stage = "save_items";
      observed.changes = changes;
      return timed(() => saveOrderItemChanges(order, changes), (ms) => { observed.saveItemsMs = ms; });
    },
    saveOrderCustomer: (id, companyId, buyer) => { observed.stage = "save_customer"; return saveOrderCustomer(id, companyId, buyer); },
    ...editCustomerDependencies,
    findOrderContact: (id, companyId) => { observed.stage = "lock_contact"; return editCustomerDependencies.findOrderContact(id, companyId); },
    findCustomerForOrder: (query) => { observed.stage = "read_customer"; return editCustomerDependencies.findCustomerForOrder(query); },
    settleTypedCustomer: (customer) => { observed.stage = "settle_customer"; return editCustomerDependencies.settleTypedCustomer(customer); },
    correctCustomer: (customer) => { observed.stage = "correct_customer"; return editCustomerDependencies.correctCustomer(customer); },
    setOrderCustomer: (id, companyId, customerId) => { observed.stage = "set_order_customer"; return editCustomerDependencies.setOrderCustomer(id, companyId, customerId); },
    moveContactToCustomer: (move) => { observed.stage = "move_contact"; return editCustomerDependencies.moveContactToCustomer(move); },
    rememberOrderDetails: (details) => { observed.stage = "remember_customer_details"; return editCustomerDependencies.rememberOrderDetails(details); },
    setFavoritePaymentMethod: (favorite) => { observed.stage = "set_favorite_payment_method"; return editCustomerDependencies.setFavoritePaymentMethod(favorite); },
    saveOrderBilling: (id, companyId, billing) => { observed.stage = "save_billing"; return saveOrderBilling(id, companyId, billing); },
    saveDelivery: (id, companyId, change) => { observed.stage = "save_delivery"; return saveDelivery(id, companyId, change); },
    saveDispatchSchedule: (id, companyId, change) => { observed.stage = "save_dispatch"; return saveDispatchSchedule(id, companyId, change); },
    readOptionDispatch: (companyId, optionId) => { observed.stage = "read_option_dispatch"; return deliverySettings.readOptionDispatch(companyId, optionId); },
    publishStockEvent: (payload) => { observed.stage = "deduct_stock"; return timed(() => publishStockEvent("order_edited", payload), (ms) => { observed.deductStockMs = ms; }); },
    publishStockIncreased: (warehouseId, variantIds) => { observed.stage = "restock"; return publishStockEvent("product_stock_increased", { companyId: access.companyId, warehouseId, variantIds }); },
    findVariantStock: readOrderStock,
    newItemId: () => randomUUID() as OrderItemId,
    setVerdictsForEdit,
    saveSellerActedAt,
    markCorrectedCases: markCorrectedCasesOfEdit,
    clock: () => new Date(),
  });
  const durationMs = Math.round(performance.now() - started);
  const parts = (["items", "customer", "delivery"] as const).filter((part) => input[part] !== undefined);
  const base = { operation: "edit_order", orderId: input.orderId, userId: access.userId, parts };
  if (result.success) {
    const before = observed.previous;
    const changes = observed.changes;
    const outcome = result.data.outcome;
    afterTransactionCommit(() => log.info({ event: "order_edit_saved", ...base, applied: result.data.applied, addedItems: changes?.added.length ?? 0, removedItems: changes?.removedItemIds.length ?? 0,
      changedQuantities: changes?.updated.length ?? 0, repricedLines: result.data.repricedLines, ...discountCounts(result.data.order), deliveryChange: input.delivery?.change?.kind ?? null,
      dispatchDayChange: before ? dispatchDayChange(before, result.data.order) : undefined,
      customerChange: !input.customer || !result.data.applied.includes("customer") ? null : input.customer.value ? "set" : "cleared",
      stockOutcome: outcome?.kind ?? null, stockDeducted: result.data.order.stockDeducted, totalChanged: before?.total.amount !== result.data.order.total.amount,
      lockWaitMs: observed.lockWaitMs, stageMs: { lock_order: observed.lockWaitMs, save_items: observed.saveItemsMs, deduct_stock: observed.deductStockMs },
      durationMs, transactionOutcome: "committed" }, "Order edit saved"));
    const addition = input.items && "add" in input.items ? input.items.add : null;
    if (addition) afterTransactionCommit(() => log.info({ event: "order_item_added", companyId: access.companyId, userId: access.userId, orderId: input.orderId,
      variantId: addition.variantId, quantity: addition.quantity, repeated: result.data.applied.length === 0 }, "order_item_added"));
    logCustomerEvents(access.companyId, result.data.order, result.data.customerEvents);
    return result;
  }
  const error = result.error;
  const previous = observed.previous;
  if (conflictCodes.includes(error.code)) {
    log.info({ event: "order_edit_conflicted", ...base, errorCode: error.code, conflictParts: error.code === "ORDER_CHANGED" ? error.parts : undefined,
      deliveryStatus: previous?.deliveryStatus, stockDeducted: previous?.stockDeducted, cancelled: previous?.cancelled, lockWaitMs: observed.lockWaitMs, durationMs }, "Order edit conflicted");
  } else if (failureCodes.includes(error.code)) {
    if (observed.stage.startsWith("settle_") || observed.stage.startsWith("correct_") || observed.stage.startsWith("set_order_customer") || observed.stage.startsWith("move_contact") || observed.stage.startsWith("remember_customer"))
      log.error({ event: "customer_write_failed", companyId: access.companyId, orderNumber: previous?.number, operation: observed.stage, errorCode: error.code }, "customer_write_failed");
    log.error({ event: "order_edit_failed", ...base, errorCode: error.code, stage: editStage(error.code, observed.stage), durationMs, err: error }, "Order edit failed");
  } else {
    if (error.code === "PHONE_BELONGS_TO_OTHER_CUSTOMER" && previous?.customerId)
      log.info({ event: "order_customer_phone_conflict", companyId: access.companyId, orderId: input.orderId, customerId: previous.customerId, otherCustomerId: error.customer.id }, "order_customer_phone_conflict");
    log.debug({ event: "order_edit_rejected", ...base, errorCode: error.code, stage: editStage(error.code, observed.stage), durationMs }, "Order edit rejected");
  }
  return result;
}

/** What the completion events say of an order's discounts: counts and booleans, never amounts. */
function discountCounts(order: OrderAggregate) {
  return { promotedLines: order.items.filter((item) => item.discounts?.promotion).length, manualLines: order.items.filter((item) => item.discounts?.manual).length,
    orderDiscount: Boolean(order.discounts?.order), freeDelivery: Boolean(order.discounts?.freeDelivery) };
}

/** Saves the pendings of a chat without dropping what it remembers when no pending is left. */
async function saveChatPendingsKeepingMemory(chatId: ChatId, pendings: ChatPendings) {
  const memory = await findChatMemory(chatId);
  return memory.success ? saveChatPendings(chatId, pendings, memory.data) : memory;
}

/** Undo runs in a producer-style transaction: lock waits end below Prisma's timer. The order lock comes first, then the chat's pendings, as the message apply does. */
async function undoConfiguredMessage(input: UndoMessageInput, access: OrderAccess) {
  const undone = await undoMessageChanges(input, access, {
    ...orderDiscountDependencies,
    transaction: (companyId, work) => producerTransaction(companyId, work),
    findOrderForUpdate,
    findChatPendingsForUpdate,
    findMessageChanges,
    findLaterChanges,
    findSellableVariants: findMainSellableVariants,
    saveItemChanges: saveOrderItemChanges,
    saveChatPendings: saveChatPendingsKeepingMemory,
    findOrderClosing,
    findDocumentClosedOrderIds,
    publishStockEvent: (payload) => publishStockEvent("order_edited", payload),
    publishStockIncreased: (warehouseId, variantIds) => publishStockEvent("product_stock_increased", { companyId: access.companyId, warehouseId, variantIds }),
    findVariantStock: readOrderStock,
    findAnsweredUnrecognized: findAnsweredUnrecognizedByMessage,
    clearUnrecognizedAnswered,
    markResolutionUndone,
    markMessageUndone,
    setUndoneVerdicts,
    releaseSupersededChanges,
    saveSellerActedAt,
    clock: () => new Date(),
    newItemId: () => randomUUID() as OrderItemId,
    pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs,
  });
  if (undone.success && undone.data.undone) {
    const { resolutionId, changeCount, pendingsRestored, pendingsEnded } = undone.data;
    afterTransactionCommit(() => resolutionId
      ? log.info({ event: "chat_pending_resolution_undone", companyId: access.companyId, userId: access.userId, resolutionId, kind: "added", orderId: input.orderId, pendingsEnded }, "chat_pending_resolution_undone")
      : log.info({ event: "order_message_undone", companyId: access.companyId, orderId: input.orderId, messageId: input.sourceId, userId: access.userId,
        changeCount, pendingsRestored, pendingsEnded }, "order_message_undone"));
  }
  return undone satisfies Result<unknown, UndoMessageError>;
}

/** The review of an order, read from one snapshot. The web loader, the review route and the answer of an undo all call it. */
function loadConfiguredOrderReview(input: LoadOrderReviewInput, access: OrderAccess, findAskedByYoyos?: FindAskedByYoyos) {
  return loadOrderReview(input, access, { inSnapshot: withinReadSnapshot, findOrder: async (id, companyId) => { const found = await findOrderAggregate(id, companyId); return found.success ? found : err({ code: found.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" : found.error.code, message: found.error.message }); }, findOrderChanges, findChatPendings, findLatestChatOrder, findOrderClosing, findDocumentClosedOrderIds, findTraceQuotes,
    findSellableVariants: findMainSellableVariants, findProductNames: findProductNoticeNames, clock: () => new Date(), pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs, findAskedByYoyos });
}

/** The photos of an order's lines, a seller read as the detail's. */
function readConfiguredOrderItemPhotos(input: Readonly<{ orderId: OrderId }>, access: OrderAccess) {
  return readOrderItemPhotos(input, access, {
    findOrder: async (id, companyId) => { const found = await findOrderAggregate(id, companyId); return found.success ? found : err({ code: found.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" : found.error.code, message: found.error.message }); },
    findVariantPhotos: products.findVariantPhotos });
}

/** A seller read, as the detail's: an unconfirmed catalog order does not exist for it. */
function loadConfiguredOrderLinkMessage(input: LoadOrderLinkMessageInput, access: OrderAccess) {
  return loadOrderLinkMessage(input, access, {
    findOrder: async (id, companyId) => { const found = await findOrderAggregate(id, companyId); return found.success ? found : err({ code: found.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" : found.error.code, message: found.error.message }); },
    loadOrderReview: loadConfiguredOrderReview, checkoutUrl });
}

/** Review confirmation runs in a producer-style transaction, because its corrections publish stock events like an edit does. */
async function confirmConfiguredOrderReview(input: ConfirmOrderReviewInput, access: SellingAccess) {
  const confirmed = await confirmOrderReview(input, access, {
    ...orderDiscountDependencies,
    transaction: (companyId, work) => producerTransaction(companyId, work),
    findOrderForUpdate, findChatPendingsForUpdate, findLatestChatOrder, findOrderClosing, findReview, findChangesAfter, findChangesByIds, saveReview, markChangesReviewed, saveChatPendings, saveLinkAction,
    findSellableVariants: findMainSellableVariants, findVariantPricing, findProductIdsOfVariants, newItemId: () => randomUUID() as OrderItemId, saveItemChanges: saveOrderItemChanges, setVerdictsForEdit, saveSellerActedAt, markCorrectedCases: markCorrectedCasesOfEdit, clock: () => new Date(),
    publishStockEvent: (payload) => publishStockEvent("order_edited", payload),
    publishStockIncreased: (warehouseId, variantIds) => publishStockEvent("product_stock_increased", { companyId: access.companyId, warehouseId, variantIds }),
    findVariantStock: readOrderStock, pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs });
  if (confirmed.success) afterTransactionCommit(() => log.info({ event: "order_review_confirmed", companyId: access.companyId, orderId: input.orderId, reviewId: input.reviewId, userId: access.userId,
    origin: input.origin, correctedItems: input.corrections.length, shownChanges: input.loaded.changeIds.length, doubtfulShown: confirmed.data.doubtfulShown, pointsAcknowledged: confirmed.data.pointsAcknowledged, repricedLines: confirmed.data.repricedLines, changedMeanwhile: confirmed.data.changedMeanwhile.length, linkAction: input.linkAction?.action ?? null }, "order_review_confirmed"));
  return confirmed;
}

/** The orders of a list page that have something to review: the batched read of section 11, a fixed number of queries whatever the page size. */
async function findOrdersToReview(items: readonly OrderAggregate[]): Promise<ReadonlySet<OrderId>> {
  const chats = items.filter((order) => order.chatId && !order.cancelled && order.completedAt === null);
  if (chats.length === 0) return new Set();
  const facts = await findReviewListFacts(chats.map((order) => order.id), [...new Set(chats.map((order) => order.chatId!))]);
  if (!facts.success) {
    log.warn({ event: "order_review_list_unavailable", companyId: getCompanyId(), errorCode: facts.error.code }, "order_review_list_unavailable");
    return new Set();
  }
  const closing = await findOrderClosing();
  if (!closing.success) {
    log.warn({ event: "order_review_list_unavailable", companyId: getCompanyId(), errorCode: closing.error.code }, "order_review_list_unavailable");
    return new Set();
  }
  const now = new Date();
  return new Set(chats.filter((order) => {
    const points = pointsOfOrder(facts.data.pendings.get(order.chatId!) ?? [], order, facts.data.latestByChat.get(order.chatId!) ?? null, now, chatMessageDependencies.limits.pendingTtlMs, closing.data);
    return reviewStatus({ closing: closing.data, order, unreviewed: facts.data.unreviewed.get(order.id) ?? [], hasPreviousReview: facts.data.reviewed.has(order.id),
      points: points.map((pending) => ({ key: { pendingId: pending.id, since: pending.pointSince }, messageId: pending.sourceMessageId, kind: "variant_missing", product: null, quantity: pending.quantity, missing: [], doubt: pending.doubt?.reason ?? null,
        acknowledged: (pending.acknowledgedAt?.getTime() ?? -1) >= pending.pointSince.getTime(), question: { language: "es", kind: "photo_product_name" } })) }).toReview;
  }).map((order) => order.id));
}

/** Whether the stored order already locks its products: the card shows no stock warning then, so the stock is not read. */
const productsLocked = (order: Pick<OrderAggregate, "cancelled" | "deliveryStatus">) => order.cancelled || order.deliveryStatus !== "pending";

/**
 * Stock of the order's sellable variants, for the «sin stock» warnings. `null` means "unknown" (the read failed or the products are locked);
 * a variant missing from the answer is not sellable. It never fails the caller.
 */
async function lineCatalog(order: Pick<OrderAggregate, "id" | "items" | "cancelled" | "deliveryStatus" | "stockDeducted">, entryPoint: "detail_loader" | "save_result"):
  Promise<Readonly<Record<string, Readonly<{ stock: number }>>> | null> {
  if (productsLocked(order)) return null;
  const variantIds = order.items.map((item) => item.variantId);
  // The stock of the order's own warehouse, whoever looks at it.
  const warehouse = await findOrderWarehouse(order.id);
  const stock = warehouse.success ? await findSellableVariantStock([warehouse.data], variantIds) : warehouse;
  if (!stock.success) {
    log.warn({ event: "order_line_catalog_unavailable", orderId: order.id, entryPoint, errorCode: stock.error.code, variantCount: variantIds.length }, "order_line_catalog_unavailable");
    return null;
  }
  return Object.fromEntries([...stock.data].map(([variantId, quantity]) => [variantId, { stock: quantity }]));
}

/** What a person's choice over a chat reads and locks, which is what a buyer message does. */
const pendingChoiceDependencies = () => ({ ...chatMessageDependencies, transaction: scopedOrderTransaction, findOrderNumbers, saveChatPendings, pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs });

/** The language of the buyers of the company's country, for a message that suggested no question. */
async function findBuyerLanguage(companyId: CompanyId) {
  const country = await walletPaymentReads.findCompanyCountry(companyId);
  if (!country.success) return country;
  return country.data ? ok(buyerLanguageForCountry(country.data)) : err({ code: "INVALID_STORED_DATA" as const, message: "The company has no known country" });
}

/** The offered products among these, as the picker shows them, with the stock of the warehouse the choice would take them from. */
async function findOfferedPendingProducts(orderId: OrderId | null, productIds: readonly ProductId[], access: OrderAccess) {
  const scope = orderId ? await readOrderStockScope(orderId, access) : await readNewChatOrderStockScope();
  const found = scope.success ? await readSaleCatalog(() => products.readPickerCatalog(scope.data, { productIds }), orderDiscountDependencies) : scope;
  if (found.success) return found;
  return err({ code: found.error.code === "INVALID_STORED_DATA" ? "INVALID_STORED_DATA" as const : "PERSISTENCE_UNAVAILABLE" as const, message: found.error.message });
}

function loadConfiguredChatPendings(messageIds: readonly ChatMessageId[], access: OrderAccess, findAskedByYoyos?: FindAskedByYoyos) {
  return loadChatPendings(messageIds, access, { inSnapshot: withinReadSnapshot, findMessageChats, findOrderClosing, findDocumentClosedOrderIds, findChatOrderTarget: chatMessageDependencies.findChatOrderTarget, findChatPendings,
    findChatOrdersOpenedSince, findResolutions: findResolutionsOfMessages, findUnverdictedChanges, findResolutionChanges, findLaterChanges, findSellableVariants: findMainSellableVariants,
    findOrderNumbers, findMessageTimes, findOfferedProducts: findOfferedPendingProducts, findProductNames: findProductNoticeNames, findOutcome, findBuyerLanguage,
    clock: () => new Date(), pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs, findAskedByYoyos });
}

async function resolveConfiguredPending(input: ResolvePendingInput, access: OrderAccess, takings: Readonly<{ attachOrder: AttachOrder }>) {
  const started = performance.now();
  const result = await resolvePending(input, access, { ...pendingChoiceDependencies(), transaction: producerTransaction, findOfferedVariants: findMainOfferedVariants, findResolution: findPendingResolution,
    findLaterMessageChanges, mainBranchId: (companyId) => mainBranchId(companyId, "resolve_pending"), allocateNumber: allocateOrderNumber, insertResolution: insertPendingResolution,
    findNextChangePosition, saveResolutionChanges, recordCaseResolution: recordResolvedProduct, attachOrder: takings.attachOrder });
  if (result.success && result.data.written) {
    const { chatId, messageId, subject, orderId, createdOrder, discountsRemoved } = result.data.written;
    log.info({ event: "chat_pending_resolved", companyId: access.companyId, userId: access.userId, chatId, messageId, pendingId: input.pendingId, resolutionId: input.resolutionId,
      kind: input.choice.kind === "add" ? "added" : "declined", subject, orderId, createdOrder, additionsOnly: result.data.written.additionsOnly, durationMs: Math.round(performance.now() - started) }, "chat_pending_resolved");
    if (discountsRemoved && orderId) orderDiscountDependencies.reportChatDiscountsRemoved({ companyId: access.companyId, orderId, messageId, ...discountsRemoved });
    // After the commit: the minute job recovers a lost event.
    if (result.data.written.attached) await publishBuyerReplyDue({ companyId: access.companyId, chatId });
  }
  return result;
}

async function askConfiguredPending(input: AskAboutPendingInput, access: OrderAccess) {
  const result = await askAboutPending(input, access, { ...pendingChoiceDependencies(), findChatLastAsk, saveChatLastAsk, findProductNames: findProductNoticeNames, findBuyerLanguage });
  if (result.success && result.data.written) log.info({ event: "chat_pending_asked", companyId: access.companyId, userId: access.userId, chatId: result.data.written.chatId,
    pendingId: input.pendingId, subject: result.data.written.subject }, "chat_pending_asked");
  return result;
}

async function undoConfiguredResolution(resolutionId: PendingResolutionId, access: OrderAccess) {
  const result = await undoResolution(resolutionId, access, { ...pendingChoiceDependencies(), findResolution: findPendingResolution, undoMessageChanges: undoConfiguredMessage, markResolutionUndone });
  if (result.success && result.data.declined) log.info({ event: "chat_pending_resolution_undone", companyId: access.companyId, userId: access.userId, resolutionId, kind: "declined",
    orderId: result.data.declined.orderId, pendingsEnded: result.data.declined.pendingsEnded }, "chat_pending_resolution_undone");
  return result;
}

/** What `invoicing` reads and writes of an order's document request; `orders` never imports `invoicing`. */
const documentRequests = {
  findDocumentRequest, lockDocumentRequest, settleDocumentRequest, deferDocumentRequest, listDueDocumentOrderIds, listCompaniesWithDueDocuments,
  /** Locks the order and answers what automatic issue decides with; null when there is no such order. */
  findOrderForAutomaticIssue: async (orderId: OrderId) => {
    const found = await findOrderForUpdate(orderId, getCompanyId() as CompanyId, "find_order_for_sale_document");
    if (!found.success) return err({ code: found.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" as const : "PERSISTENCE_UNAVAILABLE" as const, message: found.error.message });
    if (!found.data) return ok(null);
    const forSaleDocument = orderForSaleDocumentOf(found.data);
    const payments = orderStateMachine.getPaymentSummary(found.data);
    if (!forSaleDocument.success || !payments.success) return err({ code: "INVALID_STORED_DATA" as const, message: "Invalid stored order" });
    const requestedAt = await findInvoiceRequestedAt(orderId);
    if (!requestedAt.success) return requestedAt;
    return ok({ order: forSaleDocument.data, billing: found.data.billing, invoiceRequested: requestedAt.data !== null, fullyPaid: payments.data.status === "paid" });
  },
};

/** The event bus for the handlers of `composition/` that cannot import it without closing a cycle. */
export const publishApplicationEvent: ReturnType<typeof applicationEventBus>["publishEvent"] = (name, payload) => applicationEventBus().publishEvent(name, payload);

export const orders = {
  automaticIssue: { findSince: findAutomaticIssueSince, lockSetting: lockAutomaticIssueSetting, saveSince: saveAutomaticIssueSince },
  documentRequests,
  getClosing: (access: OrderClosingAccess) => getOrderClosing(access, { findOrderClosing }),
  changeClosing: async (input: Readonly<{ closing: OrderClosing }>, access: OrderClosingAccess) => {
    const result = await changeOrderClosing(input, access, { saveOrderClosing });
    if (result.success && result.data.changed) log.info({ event: "order_closing_changed", companyId: access.companyId, userId: access.userId, closing: result.data.closing }, "order_closing_changed");
    return result;
  },
  /** Only inside a transaction: empties a deleted person's name in what the orders keep. */
  removePersonName: removeOrderPersonName,
  /** Read-only: what the confirmed payments of a register shift's orders add up to, per order, method and seller. Runs inside the company's tenant context. */
  readShiftSales: (shiftId: RegisterShiftId) => readShiftSales(shiftId, getCompanyId() as CompanyId),
  // Capabilities of invoicing (section 5.9): they run inside the company's tenant context and use its active transaction when there is one.
  findOrderNumbers: (ids: readonly OrderId[]) => findOrderNumbers(ids),
  findOrderForSaleDocument: (orderId: OrderId) => findSaleDocumentOrder(orderId, getCompanyId() as CompanyId),
  lockOrderTaxSubmissionLock: (orderId: OrderId, options: Readonly<{ skipLocked: boolean }>) => lockTaxSubmissionLock(orderId, getCompanyId() as CompanyId, options),
  setTaxSubmissionLock: (orderId: OrderId, lock: TaxSubmissionLock | null) => saveTaxSubmissionLock(orderId, getCompanyId() as CompanyId, lock),
  // Notice capabilities for notifications. They run inside the company's tenant context.
  claimChatMessageNotice: (messageId: ChatMessageId) => claimNotice(messageId),
  describeChatMessageNotice: (claim: ClaimedNotice, locale: NoticeLocale) => describeNotice(claim, locale, {
    companyId: getCompanyId, findOrderNumbers, findProductNames: findProductNoticeNames, findOrderStanding: findNoticeStanding, render: renderSellerNotice }),
  releaseChatMessageNotice: (messageId: ChatMessageId) => releaseNotice(messageId),
  findSellerNoticeTarget: (messageId: ChatMessageId) => findSellerNoticeTarget(messageId, { findNoticeState, orderExists,
    findProviderMessageChat: async (id) => { const found = await findProviderMessage(id); return found.success ? ok(found.data?.chatId ?? null) : found; },
    findOpenChatOrder: async (chatId) => {
      const closing = await findOrderClosing();
      if (!closing.success) return closing;
      const found = await findChatOrderTarget(chatId, closing.data, findProductIdsOfVariants);
      return found.success ? ok(found.data.kind === "open" ? found.data.order.id : null) : found;
    } }),
  findCustomerMessage: (messageId: ChatMessageId) => findCustomerMessage(messageId, { findProviderMessage, findLatestChatOrder, findOrderNumbers }),
  findOpenQuestions: (messageIds: readonly ChatMessageId[], findAskedByYoyos?: FindAskedByYoyos) => findOpenQuestions(messageIds, { askedByYoyos: findAskedByYoyos && { find: findAskedByYoyos, findChatPendings, findProductNames: findProductNoticeNames }, findOutcomes, findMessageChats, findOrderClosing, findChatQuestionStates, findOrderQuestionFacts, findUnrecognizedMessageIds, findResolvedMessageIds }),
  findChatOrders: (messageIds: readonly ChatMessageId[]) => findChatOrders(messageIds, { findMessageChats, findOrderMarks, findOrderInProgress }),
  confirmCheckoutDelivery: async (input: ConfirmCheckoutDeliveryInput, access: CheckoutAccess) => {
    requireNoActiveTransaction();
    bindRequestOperation({ operation: "confirm_checkout" });
    const result = await withTenantIsolation(access.companyId, () => confirmCheckoutDelivery(input, access, new Date(), {
      ...orderDiscountDependencies,
      transaction: producerTransaction, findOrderForUpdate: findAnyCheckoutOrderForUpdate,
      saveBuyer: saveCheckoutBuyer, saveConfirmed: saveCheckoutConfirmed, ...checkoutCustomerDependencies,
      saveDelivery, publishStockEvent: (payload) => publishStockEvent("order_delivery_changed", payload), findVariantStock: readOrderStock,
      getStoreSettings: deliverySettings.getForCompany, resolveSelectedDeliveryRate: deliverySettings.resolveSelectedDeliveryRate,
    }));
    if (!result.success) {
      logCheckoutCustomerFailure(access.companyId, result.error);
      if ("refusal" in result.error && result.error.refusal) log.info({ event: "checkout_dispatch_day_refused", companyId: access.companyId,
        orderNumber: result.error.refusal.orderNumber, optionId: result.error.refusal.optionId, errorCode: result.error.code }, "checkout_dispatch_day_refused");
      bindRequestOperation({ outcome: result.error.code === "TOTAL_CHANGED" ? "total_changed" :
        ["PERSISTENCE_UNAVAILABLE", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR", "INVALID_STORED_DATA"].includes(result.error.code) ? "technical_failure" : "invalid_input" });
      return result;
    }
    bindRequestOperation({ outcome: result.data.changed ? "confirmed" : "already_confirmed", orderNumber: result.data.checkout.number });
    if (result.data.changed) log.info({ event: "order_checkout_confirmed", companyId: access.companyId,
      orderNumber: result.data.checkout.number, fromCatalog: result.data.fromCatalog }, "Order checkout confirmed");
    logCheckoutCustomer(access.companyId, result.data.checkout.number, result.data.customer);
    return ok(result.data.checkout);
  },
  /** The buyer's lookup of their customer on a pending checkout: it never fails, and every unavailable case answers the same no match. */
  lookupCheckoutCustomer: async (input: CheckoutLookupInput, access: CheckoutAccess): Promise<Readonly<{ match: Readonly<{ name: string; phone?: string | null }> | null }>> => {
    requireNoActiveTransaction();
    bindRequestOperation({ operation: "lookup_checkout_customer" });
    const result = await withTenantIsolation(access.companyId, () => lookupCheckoutCustomer(input, access, { findCheckoutState,
      lookupCustomer: async (by) => {
        const found = await lookupCustomer("document" in by ? { document: by.document } : { phone: by.phone as PhoneNumber });
        return found.success ? ok(found.data ? { name: found.data.name as string, phone: found.data.phone } : null) : err(checkoutFailure(found.error.message));
      } }));
    if (!result.success) {
      log.warn({ event: "checkout_customer_lookup_failed", companyId: access.companyId, kind: input.kind, errorCode: result.error.code }, "checkout_customer_lookup_failed");
      bindRequestOperation({ outcome: "technical_failure" });
      return { match: null };
    }
    log.info({ event: "checkout_customer_lookup", companyId: access.companyId, orderNumber: result.data.orderNumber, kind: input.kind, matched: result.data.matched, state: result.data.state }, "checkout_customer_lookup");
    bindRequestOperation({ outcome: "loaded" });
    return { match: result.data.match };
  },
  setDelivery: (input: SetDeliveryInput, context: OrderAccess) => setConfiguredOrderDelivery(input, context),
  edit: (input: EditOrderInput, access: SellingAccess) => editConfiguredOrder(input, access),
  undoMessage: (input: UndoMessageInput, access: OrderAccess) => undoConfiguredMessage(input, access),
  loadChatPendings: loadConfiguredChatPendings,
  resolvePending: resolveConfiguredPending,
  askAboutPending: askConfiguredPending,
  undoResolution: undoConfiguredResolution,
  loadOrderReview: loadConfiguredOrderReview,
  readItemPhotos: readConfiguredOrderItemPhotos,
  loadOrderLinkMessage: loadConfiguredOrderLinkMessage,
  confirmOrderReview: confirmConfiguredOrderReview,
  recordLinkAction: async (input: RecordLinkActionInput, access: OrderAccess) => {
    const recorded = await recordLinkAction(input, access, { orderExists: async (orderId) => orderExists(orderId), saveLinkAction, clock: () => new Date() });
    if (recorded.success) log.info({ event: "order_link_action_recorded", companyId: access.companyId, orderId: input.orderId, userId: access.userId, action: input.action }, "order_link_action_recorded");
    return recorded;
  },
  revisions: orderRevisions,
  lineCatalog,
  createCatalogOrder: createConfiguredCatalogOrder,
  /** Whether a catalog order was confirmed in the checkout; a missing, pending or other company's order is `not_confirmed`. */
  readCatalogOrderConfirmation: (companyId: CompanyId, orderId: OrderId) => withTenantIsolation(companyId, () => readConfirmation(companyId, orderId)),
  checkoutUrl,
  checkoutUrlFor,
  /** The language of what the business writes to its buyers, by the company's country. */
  buyerLanguageOf: buyerLanguageForCountry,
  resolveBuyerAccess,
  getBuyerPaymentView,
  enableCheckout: async (orderId: OrderId, access: OrderAccess) => {
    requireNoActiveTransaction();
    bindRequestOperation({ operation: "enable_checkout" });
    const result = await withTenantIsolation(access.companyId, () => enableOrderCheckout(orderId, access, { findOrder: findSellerCheckoutOrder }));
    if (!result.success) { rejectedCheckout(result.error); return result; }
    const link = await checkoutUrl(access.companyId, orderId);
    bindRequestOperation({ outcome: link.success ? "loaded" : link.error.code === "SUBDOMAIN_REQUIRED" ? "unavailable" : "technical_failure", orderNumber: result.data.number });
    return map(link, (url) => ({ url }));
  },
  getCheckout: (access: CheckoutAccess) => readCheckout(access, getCheckoutDependencies),
  /** The order total a quoted rate would produce, by the same charge rule as assigning it. */
  previewOrderTotal,
  /** Discounts capability for the quotations, which may not read discounts themselves. */
  activeFreeDeliveries: (companyId: CompanyId) => withTenantIsolation(companyId, () => orderDiscountDependencies.activeFreeDeliveries()),
  getCheckoutView: async (access: CheckoutAccess) => map(await readCheckout(access, getCheckoutViewDependencies), ({ checkout }) => checkout),
  confirmCheckout: async (input: ConfirmOrderCheckoutInput, access: CheckoutAccess) => {
    requireNoActiveTransaction();
    bindRequestOperation({ operation: "confirm_checkout" });
    const result = await withTenantIsolation(access.companyId, () => confirmOrderCheckout(input, access, new Date(), checkoutDependencies));
    if (!result.success) { logCheckoutCustomerFailure(access.companyId, result.error); rejectedCheckout(result.error); return result; }
    bindRequestOperation({ outcome: result.data.changed ? "confirmed" : "already_confirmed", orderNumber: result.data.checkout.number });
    if (result.data.changed) log.info({ event: "order_checkout_confirmed", companyId: access.companyId, orderNumber: result.data.checkout.number, fromCatalog: result.data.fromCatalog }, "Order checkout confirmed");
    logCheckoutCustomer(access.companyId, result.data.checkout.number, result.data.customer);
    return ok(result.data.checkout);
  },
  /** The page with the set of its orders that need the seller's review (`toReview`). */
  listAggregates: async (criteria: Parameters<typeof listOrderAggregates>[0], context: Parameters<typeof listOrderAggregates>[1]) => {
    const page = await listOrderAggregates(criteria, context, findOrderAggregates);
    return page.success ? ok<AggregatePage & Readonly<{ toReview?: ReadonlySet<OrderId> }>>({ ...page.data, toReview: await findOrdersToReview(page.data.items) }) : page;
  },
  /** Read-only: how many orders match the listing criteria, ignoring the page. */
  countAggregates: (criteria: Parameters<typeof countOrderAggregates>[0], context: Parameters<typeof countOrderAggregates>[1]) =>
    countOrderAggregates(criteria, context, countOrderAggregateRows),
  /** Read-only: the company's orders among these ids with their derived state, one query. */
  getAggregatesByIds: (ids: readonly OrderId[], companyId: CompanyId) => findOrderAggregatesByIds(ids, companyId),
  /** Read-only: the customer the order is tied to now, in one query. */
  readCustomer: (orderId: OrderId, context: OrderAccess) => readOrderCustomer({ orderId }, context, findOrderCustomer),
  /** Read-only: the real kind and copied method of each confirmed or voided payment, in one query. */
  readPaymentMethods: (orderId: OrderId, context: OrderAccess) => readOrderPaymentMethods({ orderId }, context, findPaymentMethodNames),
  getAggregate: (id: Parameters<typeof getOrderAggregate>[0], context: Parameters<typeof getOrderAggregate>[1]) =>
    getOrderAggregate(id, context, findOrderAggregate),
  /** Read-only. An unconfirmed catalog order and another company's number both answer `ORDER_NOT_FOUND`. */
  getAggregateByNumber: (input: Parameters<typeof getOrderAggregateByNumber>[0], context: Parameters<typeof getOrderAggregateByNumber>[1]) =>
    getOrderAggregateByNumber(input, context, findOrderAggregateByNumber),
  /** Read-only: whether the company has an order the seller can see. */
  hasAny: (input: Parameters<typeof hasAnyOrder>[0], context: Parameters<typeof hasAnyOrder>[1]) => hasAnyOrder(input, context, existsOrder),
  /** Read-only: count, balance and pending reports over every unpaid order matching the listing filters. */
  summarizeUnpaid: (input: Parameters<typeof summarizeUnpaidOrders>[0], context: Parameters<typeof summarizeUnpaidOrders>[1]) =>
    summarizeUnpaidOrders(input, context, summarizeUnpaidInDatabase),
  /** Read-only: the filtered pending orders scheduled today or earlier with their readiness, 20 per page. */
  listDispatchQueue: readDispatchQueue,
  /** Read-only: `stockDue` and the current-stock shortfall of full orders. */
  describeDispatchStock: describeOrdersDispatchStock,
  /** Pure: the readiness of a full order given its `describeDispatchStock` entry; `null` when it is cancelled or no longer pending. */
  describeDispatchReadiness: (order: OrderAggregate, stock: DispatchStock) => describeDispatchReadiness(toReadinessSubject(order), stock),
  ship: (id: Parameters<typeof registerShipment>[0], context: Parameters<typeof registerShipment>[1]) =>
    registerShipment(id, context, fulfillmentDependenciesFor("ship_order")),
  updateShipping: (input: Parameters<typeof updateOrderShipping>[0], context: Parameters<typeof updateOrderShipping>[1]) =>
    updateOrderShipping(input, context, { ...fulfillmentDependenciesFor("update_order_shipping"), saveDispatchSchedule } satisfies UpdateOrderShippingDependencies),
  deliver: (id: Parameters<typeof registerDelivery>[0], context: Parameters<typeof registerDelivery>[1]) =>
    registerDelivery(id, context, fulfillmentDependenciesFor("deliver_order")),
  cancel: async (id: Parameters<typeof cancelOrder>[0], context: Parameters<typeof cancelOrder>[1]) => {
    requireNoActiveTransaction();
    let failure: EventBusError | undefined;
    const publishOrderCancelled: CancelOrderDependencies["publishOrderCancelled"] = async (payload) => {
      const published = await applicationEventBus().publishEvent("order_cancelled", payload);
      if (!published.success) failure = published.error;
      return published;
    };
    const result = await cancelOrder(id, context, { transaction: cancellationTransaction, findOrderForUpdate, saveCancellation, settleUnreviewedChanges, publishOrderCancelled, clock: () => new Date() });
    if (failure && result.success) log.error({ event: "order_cancelled_publish_failed", companyId: context.companyId, orderId: id, orderNumber: result.data.number, errorCode: failure.code, err: failure }, "order_cancelled_publish_failed");
    return result;
  },
  registerImmediateSale: (input: Parameters<typeof registerImmediateSale>[0], context: Parameters<typeof registerImmediateSale>[1]) =>
    registerImmediateSale(input, context, { ...orderDiscountDependencies, transaction: immediateTransaction, orderExists,
      findVariants: findSellableOrderVariants, resolveSaleBranch, saveOrder: savePendingOrder, allocateNumber: allocateOrderNumber, ...newOrderCustomerDependencies,
      savePayment, publishPaymentConfirmed: (payload) => publishStockEvent("payment_confirmed", payload), saveFulfillment: saveFulfillmentNoting(true),
      newItemId: () => randomUUID() as OrderItemId, newPaymentId: () => randomUUID() as PaymentId, clock: () => new Date() }),
  registerPayment: async (input: Parameters<typeof registerPayment>[0], context: Parameters<typeof registerPayment>[1]) => {
    let applied = false;
    const markSaved: typeof savePayment = async (...args) => { const result = await savePayment(...args); if (result.success) applied = true; return result; };
    const markUpdated: typeof updatePayment = async (...args) => { const result = await updatePayment(...args); if (result.success) applied = true; return result; };
    const result = logPaymentMethodNotFound(await registerPayment(input, context, { transaction: paymentTransaction, findOrderForUpdate, findPaymentMethodsForPayments,
      savePayment: markSaved, updatePayment: markUpdated, saveCompletion: saveCompletionNoting(true), settleUnreviewedChanges,
      publishPaymentConfirmed: (payload) => publishStockEvent("payment_confirmed", payload), findVariantStock: readOrderStock, clock: () => new Date() }), input, context);
    if (result.success) {
      const { order, stockDue } = result.data;
      const stockStatus = order.stockDeducted ? "deducted" : stockDue?.kind ?? "not_due";
      if (applied) log.info({ event: "payment_confirmed", paymentId: input.paymentId, actorKind: "seller", userId: context.userId,
        source: input.source ?? "manual", stockStatus, ...methodLogFields(order, input.paymentId), transactionOutcome: "committed" }, "payment_confirmed");
      else log.debug({ event: "payment_operation_replayed", operation: "confirm", paymentId: input.paymentId }, "payment_operation_replayed");
    } else if (result.error.code === "PAYMENT_EXCEEDS_BALANCE") logExceededBalance(result, "confirm", input, context);
    else if (result.error.code === "PAYMENT_CONFLICT") log.debug({ event: "payment_operation_conflict", operation: "confirm",
      paymentId: input.paymentId, errorCode: result.error.code }, "payment_operation_conflict");
    return result;
  },
  reportPayment: async (input: Parameters<typeof reportPayment>[0], access: Parameters<typeof reportPayment>[1]) => {
    let applied = false;
    const markSaved: typeof savePayment = async (...args) => { const result = await savePayment(...args); if (result.success) applied = true; return result; };
    const result = await reportPayment(input, access, { transaction: reportTransaction, findOrderForUpdate, findReceipt: findAvailablePublicImage,
      savePayment: markSaved, clock: () => new Date() });
    if (result.success) {
      // After the commit, replays included: the matcher ignores a decided report, so a buyer's retry recovers a lost publication. A failure leaves the report for manual review.
      const published = await applicationEventBus().publishEvent("payment_reported", { companyId: access.companyId, orderId: access.orderId, paymentId: input.paymentId });
      if (!published.success) log.error({ event: "payment_reported_publish_failed", paymentId: input.paymentId, orderId: access.orderId, companyId: access.companyId,
        errorCode: published.error.code }, "payment_reported_publish_failed");
      if (applied) log.info({ event: "payment_reported", paymentId: input.paymentId, imageId: input.receiptImageId,
        actorKind: "buyer", outcome: "applied" }, "payment_reported");
      else log.debug({ event: "payment_operation_replayed", operation: "report", paymentId: input.paymentId }, "payment_operation_replayed");
    } else if (result.error.code === "PAYMENT_CONFLICT") log.debug({ event: "payment_operation_conflict", operation: "report",
      paymentId: input.paymentId, errorCode: result.error.code }, "payment_operation_conflict");
    return result;
  },
  voidPayment: async (input: Parameters<typeof voidPayment>[0], context: Parameters<typeof voidPayment>[1]) => {
    let applied = false;
    const markUpdated: typeof updatePayment = async (...args) => { const result = await updatePayment(...args); if (result.success) applied = true; return result; };
    const result = await voidPayment(input, context, { transaction: voidTransaction, findOrderForUpdate,
      updatePayment: markUpdated, saveCompletion, clock: () => new Date() });
    if (result.success) {
      if (applied) log.info({ event: "payment_voided", paymentId: input.paymentId, actorKind: "seller", userId: context.userId,
        outcome: "applied", transactionOutcome: "committed" }, "payment_voided");
      else log.debug({ event: "payment_operation_replayed", operation: "void", paymentId: input.paymentId }, "payment_operation_replayed");
    }
    return result;
  },
  listWalletCandidates: listConfiguredWalletCandidates,
  confirmWithWalletPayment: confirmConfiguredWithWalletPayment,
  rejectPayment: async (input: Parameters<typeof rejectPayment>[0], context: Parameters<typeof rejectPayment>[1]) => {
    const result = await rejectPayment(input, context, { transaction: rejectTransaction, findOrderForUpdate, updatePayment, clock: () => new Date() });
    if (result.success) {
      if (result.data.applied) log.info({ event: "payment_rejected", companyId: context.companyId, userId: context.userId, orderId: input.orderId,
        paymentId: input.paymentId, hasReason: input.reason !== null && input.reason.trim() !== "" }, "payment_rejected");
      else log.debug({ event: "payment_operation_replayed", operation: "reject", paymentId: input.paymentId }, "payment_operation_replayed");
    } else if (result.error.code === "PAYMENT_CONFLICT") log.debug({ event: "payment_operation_conflict", operation: "reject",
      paymentId: input.paymentId, errorCode: result.error.code }, "payment_operation_conflict");
    return result;
  },
  describeStockDue,
  readDiscountLimit: (access: Pick<SellingAccess, "discountAuthority">) => readDiscountLimit(access, orderDiscountDependencies),
  create: (input: Parameters<typeof createOrder>[0], context: Parameters<typeof createOrder>[1]) =>
    createOrder(input, context, { ...orderDiscountDependencies, transaction: pendingTransaction, orderExists,
      findVariants: findSellableOrderVariants, resolveSaleBranch, saveOrder: savePendingOrder, allocateNumber: allocateOrderNumber, ...newOrderCustomerDependencies,
      newItemId: () => randomUUID() as OrderItemId, clock: () => new Date() }),
  list: (criteria: Parameters<typeof listOrders>[0]) => listOrders(criteria, findOrders),
  /** The sale catalog with regular prices and the active promotions of each product. */
  searchProducts: (scope: StockScope, search: string, variantIds?: readonly string[], filter?: Readonly<{ inStock: boolean }>) =>
    readSaleCatalog(() => searchSaleCatalog(scope, search, variantIds, filter), orderDiscountDependencies),
  /** The picker of the app: offered products only, each with its photo, its regular prices and its active promotions. */
  searchPickerProducts: (scope: StockScope, query: PickerCatalogQuery) => readSaleCatalog(() => products.readPickerCatalog(scope, query), orderDiscountDependencies),
  readSaleScope,
  readOrderStockScope,
  readNewChatOrderStockScope,
  describePlace,
  findSalePrices: (ids: readonly VariantId[]) => readSaleVariantPrices(ids, { ...orderDiscountDependencies, findVariantPricing, findProductIdsOfVariants }),
  /** Sale price and tiers of any variant of the company, active or not: the estimate of the lines an edit keeps. */
  findVariantPricing,
  /** Runs `work` in the one budgeted repeatable-read snapshot of a sales call; every sales read below, and the storefront read, join it. Logs nothing: the caller owns the event. */
  readSalesForAssistant: <T, E extends AppError>(work: () => Promise<Result<T, E>>): Promise<Result<T, E | SalesReadError>> => salesSnapshot(work),
  ...salesSummaryOperations,
  /** Per bucket [bounds[i], bounds[i+1]), the visible, not cancelled orders created in it; runs inside the caller's tenant scope and snapshot. */
  countSalesPerBucket,
  ...soldVariantsOperations,
  /** Per discount id, how many of the company's orders used it. Runs inside the caller's tenant context. */
  countOrdersByDiscount: (input: DiscountUsageInput, access: Readonly<{ companyId: CompanyId }>) => countOrdersByDiscount(input, access, { readDiscountUsage }),
};

// The products composition imports the event handlers that import this module, so `products` is only read when a message is applied.
const readChatMessage = createChatReaderFromEnv(process.env);
const readingBudgets = readReadingBudgets(process.env);
/** Read once at module load, so an invalid retention or batch fails the worker and the web at startup, like the reading limits. */
const screenshotCaseSettings = readScreenshotCaseSettings(process.env);
const readingLimits = (() => {
  const limits = readReadingLimits(process.env);
  if (!limits.success) throw new Error(limits.error.message);
  return limits.data;
})();
/** The staged reader's ports from the env; null without OPENAI_API_KEY and no fake. Built on first use so that nothing starts, or fails startup, before a message is read. */
let stagedPorts: ReturnType<typeof readerStagesFromEnv> | undefined;
export const createReaderStagePorts = () => (stagedPorts ??= readerStagesFromEnv(process.env, readingBudgets.stageInputMaxChars));

let shadowReaderCache: ApplyChatMessageDependencies["shadowReader"] | undefined;
/** The legacy shadow reader, built on first use: null when `READER_SHADOW_LEGACY` is off or no model provider is configured. */
function legacyShadowReader(): ApplyChatMessageDependencies["shadowReader"] {
  if (shadowReaderCache !== undefined) return shadowReaderCache;
  const config = readShadowConfig(process.env);
  if (!config.success) throw new Error(config.error.message);
  const limits = readChatMessageLimits(process.env);
  const model = readChatReaderEnv(process.env).AI_READER_MODEL;
  shadowReaderCache = config.data.legacy && readChatMessage
    ? createLegacyShadowReader({ readChatMessage, findOrderClosing, findDocumentClosedOrderIds, findChatOrderTarget: (chatId, closing) => findChatOrderTarget(chatId, closing, findProductIdsOfVariants), findChatOrdersOpenedSince, findChatPendings,
      findProductsForReading: (ids) => products.findProductsForReading(ids), findMessageCandidates: (text) => products.findMessageCandidates(text),
      costOf: (usage) => { const price = priceOf(model); return price ? (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000 : null; },
      clock: () => new Date(), limits })
    : null;
  return shadowReaderCache;
}

/** What a buyer's words about having their order need. Nobody delivers on a screen, so the seller is asked to send the document it issues. */
export function receptionDependencies(): ReceptionDependencies {
  return { findOrdersAwaitingDelivery, findReceptionCandidates, findProductIdsOfVariants, saveDeliveredMessage, addToldDoubt,
    delivery: { ...fulfillmentDependenciesFor("deliver_order"), saveFulfillment: saveFulfillmentNoting(false) } };
}

/** The voucher readers by country. */
const voucherReadersByCountry: Readonly<Partial<Record<Country, readonly CourierVoucherReader[]>>> = { PE: peruVoucherReaders };

async function findVoucherReaders(companyId: CompanyId) {
  const country = await walletPaymentReads.findCompanyCountry(companyId);
  return country.success ? ok(country.data ? voucherReadersByCountry[country.data] ?? [] : []) : country;
}

/** What the seller's voucher photo needs. Nobody ships on a screen. A test gives its own readers of vouchers and of photos. */
export function voucherDependencies(): Omit<ShipmentVoucherDependencies, "sentBeforeDays"> {
  return { findVoucherReaders, findCouriers, findOrdersAwaitingVoucher, readImage: (imageId, signal) => readImageBytes(imageId, { signal }), readImageText,
    transaction: producerTransaction, lockContact, findVoucherCandidates, findCompanyCourierCodes, findCourierAgencies, isVoucherNumberUsed,
    shipment: { ...fulfillmentDependenciesFor("ship_order"), saveFulfillment: saveFulfillmentNoting(false) }, saveShipmentVoucher, findProductIdsOfVariants,
    addToldDoubt, recordOutcome, clock: () => new Date() };
}

const chatMessageDependencies: ApplyChatMessageDependencies = {
  ...orderDiscountDependencies,
  reception: receptionDependencies(),
  voucher: voucherDependencies(),
  findAutomaticIssueSince,
  saveInvoiceRequest,
  lockInvoiceRequestOrders,
  mentionsInvoice,
  replies: null,
  findOutcome,
  findSourceMessage: async (id) => {
    const found = await findOrderSourceMessage(id);
    if (!found.success || !found.data) return found as Result<null, Persistence>;
    const message = found.data;
    return ok({ ...message, companyId: message.companyId as string as CompanyId, chatId: message.chatId as ChatId,
      contactId: message.contactId as ContactId, uploadedByUserId: message.uploadedByUserId as string | null as UserId | null, imageId: message.imageId as ImageId | null });
  },
  findOrderClosing,
  findDocumentClosedOrderIds,
  findChatOrderTarget: (chatId, closing) => findChatOrderTarget(chatId, closing, findProductIdsOfVariants),
  publishStockEvent: (payload) => publishStockEvent("order_edited", payload),
  publishStockIncreased: (warehouseId, variantIds) => publishStockEvent("product_stock_increased", { companyId: getCompanyId() as CompanyId, warehouseId, variantIds }),
  findVariantStock: readOrderStock,
  findVariantPricing,
  readCapture: async (bytes, signal) => {
    const text = await readImageText(bytes, signal);
    // Wallet captures are read by the rules of the one country that has them.
    return text.success ? paymentCaptureOf(text.data, peruCaptureRules) : null;
  },
  registerTakenCapture: (input, access) => takenOrders.registerTakenCapture(input, access),
  findChatOrdersOpenedSince,
  findChatPendings,
  findChatPendingsForUpdate,
  findChatMemory,
  findAnsweredUnrecognizedForUpdate,
  deleteUnrecognizedPendings,
  markUnrecognizedAnswered,
  hasOutgoingMessageBetween: (chatId, after, until) => hasOutgoingMessageBetween(chatId, after, until),
  findLiveResolutions,
  markResolutionRepeated,
  saveChatPendings,
  readImage: (imageId) => readImageBytes(imageId),
  identifyProductsInImage: (input, signal) => products.identifyProductsInImage(input, signal),
  findTagVocabulary: () => products.findTagVocabulary(),
  findRecentPhotoProducts,
  recordCaseResolution: recordResolvedProduct,
  savePhotoSearch: insertPhotoSearch,
  saveScreenshotCase: (input: SaveScreenshotCaseInput) => saveScreenshotCase(input, { taxonomyVersion: () => products.taxonomyVersion(), retentionDays: screenshotCaseSettings.retentionDays, insertScreenshotCase }),
  loadReadingContext: (message, target, pendings, photoMemory, closing, reply) => loadReadingContext(message, target, pendings, photoMemory, closing, reply),
  findMentionCandidates: (mentions) => products.findMentionCandidates(mentions),
  findProductsForReading: (productIds) => products.findProductsForReading(productIds),
  catalogSearchReadiness: () => products.catalogSearchReadiness(),
  get stages() { return createReaderStagePorts(); },
  readChatMessage,
  createDeadline: (budgetMs, meta, jobSignal) => createReadingDeadline(budgetMs, meta, Date.now, jobSignal).signal,
  withAbort,
  // A message and a choice publish stock events, so their waits are bounded like every publisher's.
  transaction: producerTransaction,
  lockContact,
  ensureCustomerForContact: async (contactId) => {
    const ensured = await ensureCustomerForContact(contactId);
    return ensured.success ? ok({ customerId: ensured.data.customerId as CustomerId, buyer: chatOrderBuyerCopy(ensured.data.customer) }) : ensured;
  },
  findChatOrderTargetForUpdate: (chatId, closing) => findChatOrderTargetForUpdate(chatId, closing, findProductIdsOfVariants),
  allocateNumber: () => allocateOrderNumber(getCompanyId() as CompanyId),
  mainBranchId: () => mainBranchId(getCompanyId() as CompanyId, "apply_chat_message"),
  saveNewOrder: (order, link) => savePendingOrder(order, link),
  saveItemChanges: saveChatItemChanges,
  recordOrderMessage: recordProcessedMessage,
  findUnverdictedChanges,
  findChangeNoticeFacts,
  saveMessageChanges,
  newChangeId: () => randomUUID() as OrderItemChangeId,
  recordOutcome,
  newOrderId: () => randomUUID() as OrderId,
  newItemId: () => randomUUID() as OrderItemId,
  newPendingId: () => randomUUID() as ChatPendingId,
  clock: () => new Date(),
  buildMessageTrace,
  saveMessageTrace,
  // Phase 5 only: the legacy reader runs beside the staged one and never applies anything. T17 removes it.
  get shadowReader() { return legacyShadowReader(); },
  limits: { ...readChatMessageLimits(process.env), ...readingLimits },
};

type ReadingContextLoader = (message: ReadingMessage, target: Parameters<typeof loadReadingContextWith>[2], pendings: Parameters<typeof loadReadingContextWith>[3],
  photoMemory: Parameters<typeof loadReadingContextWith>[4], closing: Parameters<typeof loadReadingContextWith>[5], reply?: Parameters<typeof loadReadingContextWith>[6]) => ReturnType<typeof loadReadingContextWith>;

/** The loader of the reading input on a given clock (a test moves the clock; production uses the real one). */
export const createReadingContextLoader = (clock: () => Date): ReadingContextLoader => (message, target, pendings, photoMemory, closing, reply) => loadReadingContextWith({ findRecentChatMessages, findMaskedTexts, findPhotoSearches, findOutcome, findShopCurrency, findProductsForReading: (ids) => products.findProductsForReading(ids),
  findDocumentClosedOrderIds, findChatOrdersOpenedSince, clock, pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs, budgets: readingBudgets }, message, target, pendings, photoMemory, closing, reply);

/** The input of the staged reader's three stages for a message: recent chat messages, masks, the latest photo outcome, order lines and pendings. */
export const loadReadingContext: ReadingContextLoader = (message, target, pendings, photoMemory, closing, reply) => createReadingContextLoader(chatMessageDependencies.clock)(message, target, pendings, photoMemory, closing, reply);

type Persistence = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

/** The notice is published after the commit; a failure never raises: the order change stands and the notice is lost. */
export const publishChatMessageProcessed: PublishChatMessageProcessed = async (payload) => {
  try {
    return await applicationEventBus().provider.publish("chat_message_processed", payload, { eventId: payload.messageId, occurredAt: new Date().toISOString() });
  } catch (cause) {
    log.error({ event: "chat_message_processed_publish_failed", companyId: payload.companyId, messageId: payload.messageId, err: cause }, "chat_message_processed_publish_failed");
    return err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "Event publication failed" });
  }
};

/** After the commit of the reading; the minute job recovers a lost event. */
const publishBuyerReplyDue: PublishBuyerReplyDue = async (payload) => {
  try {
    return await applicationEventBus().provider.publish("buyer_reply_due", payload, { eventId: randomUUID(), occurredAt: new Date().toISOString() });
  } catch (cause) {
    log.error({ event: "buyer_reply_due_publish_failed", companyId: payload.companyId, chatId: payload.chatId, err: cause }, "buyer_reply_due_publish_failed");
    return err({ code: "EVENT_BUS_UNAVAILABLE" as const, message: "Event publication failed" });
  }
};

const chatMessageHandlerDependencies: ChatMessageHandlerDependencies = {
  withTenant: withTenantIsolation,
  apply: (input, signal) => applyChatMessage(input, chatMessageDependencies, signal),
  recordFailedOutcome: recordFailedChatMessage({ transaction: (work) => scopedOrderTransaction(getCompanyId(), work), insertFailedOutcome, saveLastIncomingPhotoOfMessageChat }),
  publishNotice: publishChatMessageProcessed,
  publishReplyDue: publishBuyerReplyDue,
  deadlineMs: chatMessageDeadlineMs,
  retries: chatMessagePolicy.retries,
};

/** Handler of `message_created`, with the capabilities of automatic replies composed by the caller. */
export const createApplyChatMessageHandler = (replies: ReplyCapabilities) => createChatMessageHandler({
  ...chatMessageHandlerDependencies,
  // Spread per message: the lazy ports of the dependencies are built when the first message is read, as without replies.
  apply: (input, signal) => applyChatMessage(input, { ...chatMessageDependencies, replies }, signal),
});
/** Handler of the dead-letter queue of `apply-chat-message`: releases the chat of a message that cannot be applied. */
export const chatMessageDeadLetterHandler = createChatMessageDeadLetterHandler(chatMessageHandlerDependencies);

/** Wallet matching. The read-payment capabilities run in the caller's tenant transaction; the lazy wrappers keep module load free of repository access. */
/** `attended` is true for «Es este pago» and false for the automatic match. */
const confirmWalletPaymentDependencies = (attended: boolean): ConfirmWalletPaymentDependencies => ({ findOrderForUpdate, consumeWalletPayment: (id, since, consumedAt) => walletPaymentReads.consumeWalletPayment(id, since, consumedAt),
  findSingleWalletOfProvider, updatePayment, saveCompletion: saveCompletionNoting(attended), settleUnreviewedChanges, publishPaymentConfirmed: (payload) => publishStockEvent("payment_confirmed", payload), findVariantStock: readOrderStock, clock: () => new Date() });
const confirmWalletPaymentStep = (attended: boolean): ConfirmWithWalletPaymentDependencies["confirm"] => (input) => confirmWalletPayment(input, confirmWalletPaymentDependencies(attended));
const walletMatchLimits = readWalletMatchLimits(process.env);
const matchWalletPaymentDependencies: MatchWalletPaymentDependencies = { transaction: producerTransaction,
  findReportForMatch: (orderId, paymentId) => findReportForMatch(orderId, paymentId),
  findOrderForUpdate: (id, companyId) => findOrderForUpdate(id, companyId),
  findPairablePayments: (filter) => walletPaymentReads.findPairablePayments(filter),
  findPairablePayment: (id, since) => walletPaymentReads.findPairablePayment(id, since),
  findEligibleReportsBefore: (before, currency) => findEligibleReportsBefore(before, currency),
  updatePayment: (payment, companyId, expectedStatus) => updatePayment(payment, companyId, expectedStatus),
  confirm: confirmWalletPaymentStep(false), clock: () => new Date(),
  limits: { seedReports: walletMatchLimits.seedReports, seedBudgetMs: walletMatchLimits.seedBudgetMs } };

/** Name rules by country. A country that is not here never matches automatically. */
const nameMatchRulesByCountry: Readonly<Partial<Record<Country, NameMatchRules>>> = { PE: peruNameMatchRules };

/** The rules of the company's country, once per job. A failed read is a failure (retried), never a country without rules. */
async function findNameMatchRules(companyId: CompanyId) {
  const country = await walletPaymentReads.findCompanyCountry(companyId);
  return country.success ? ok(country.data ? nameMatchRulesByCountry[country.data] ?? null : null) : country;
}

/** The automatic confirmation: a log after the commit, with ids only (never a name, the amount or the code). */
async function matchConfiguredWalletPayment(seed: Parameters<typeof matchWalletPayment>[0], access: Parameters<typeof matchWalletPayment>[1], rules: NameMatchRules | null) {
  const result = await matchWalletPayment(seed, access, rules, matchWalletPaymentDependencies);
  if (result.success) for (const outcome of result.data.outcomes) if (outcome.kind === "confirmed" && outcome.orderId && outcome.paymentId)
    log.info({ event: "payment_confirmed", companyId: access.companyId, orderId: outcome.orderId, paymentId: outcome.paymentId,
      actorKind: "system", source: "wallet_match", walletPaymentId: outcome.walletPaymentId, stockStatus: outcome.stockStatus, paymentKind: "digital_wallet", hasPaymentMethod: outcome.paymentMethodAttached, transactionOutcome: "committed" }, "payment_confirmed");
  return result;
}

const matchWalletPaymentHandlers = createMatchWalletPaymentHandlers({ withTenant: withTenantIsolation, findNameRules: findNameMatchRules, match: matchConfiguredWalletPayment,
  pendingReportsWarn: walletMatchLimits.pendingReportsWarn });
/** Handler of `payment_reported`. */
export const matchReportedPaymentHandler = matchWalletPaymentHandlers.reported;
/** Handler of `wallet_payment_received`. */
export const matchReceivedWalletPaymentHandler = matchWalletPaymentHandlers.received;

/** The seller's candidates of a pending report. A missing sender key is the same "service unavailable" as a failed read. */
function listConfiguredWalletCandidates(input: Parameters<typeof listWalletCandidates>[0], access: Parameters<typeof listWalletCandidates>[1]) {
  return listWalletCandidates(input, access, { findReportForMatch: (orderId, paymentId) => findReportForMatch(orderId, paymentId),
    findAvailableWalletPaymentsWithSender: async (amount, since) => {
      const read = await walletPaymentReads.findAvailableWalletPaymentsWithSender(amount, since);
      return read.success ? read : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: read.error.message });
    }, clock: () => new Date() });
}

/** **Es este pago**: logs after the commit, ids only. */
async function confirmConfiguredWithWalletPayment(input: Parameters<typeof confirmWithWalletPayment>[0], context: Parameters<typeof confirmWithWalletPayment>[1]) {
  const result = await confirmWithWalletPayment(input, context, { transaction: producerTransaction, confirm: confirmWalletPaymentStep(true) });
  if (result.success) {
    const { order, stockDue, replayed } = result.data;
    if (replayed) log.debug({ event: "payment_operation_replayed", operation: "wallet_match", paymentId: input.paymentId }, "payment_operation_replayed");
    else log.info({ event: "payment_confirmed", companyId: context.companyId, orderId: input.orderId, paymentId: input.paymentId, actorKind: "seller", userId: context.userId,
      source: "wallet_match", walletPaymentId: input.walletPaymentId, stockStatus: order.stockDeducted ? "deducted" : stockDue?.kind ?? "not_due", ...methodLogFields(order, input.paymentId), transactionOutcome: "committed" }, "payment_confirmed");
  } else if (result.error.code !== "PERSISTENCE_UNAVAILABLE") log.info({ event: "wallet_payment_pick_refused", orderId: input.orderId, paymentId: input.paymentId,
    walletPaymentId: input.walletPaymentId, errorCode: result.error.code }, "wallet_payment_pick_refused");
  return result;
}

/** The verdicts CLI: counts over every company through the definer aggregate, with its own statement timeout read at call time. */
export function reportConfiguredVerdictLabels(input: ReportVerdictLabelsInput) {
  const timeoutMs = readVerdictReportTimeoutMs(process.env);
  return reportVerdictLabels(input, { countVerdicts: (since, until) => countVerdicts(since, until, timeoutMs) });
}

export { findOrderReferences } from "@core/src/features/orders/infrastructure/order-references";

/** What a reply can be about, for `automatic-replies`: inside the company's tenant context. */
export function readConfiguredReplyState(chatId: ChatId, messageIds: readonly ChatMessageId[]) {
  const companyId = getCompanyId() as CompanyId;
  return readReplyState(chatId, messageIds, {
    findOutcomes: async (ids) => {
      const found = await findOutcomes(ids);
      return found.success ? ok(new Map(found.data.map((stored) => [stored.messageId, stored.outcomes]))) : found;
    },
    findOrderClosing, findDocumentClosedOrderIds, findChatOrderTarget: chatMessageDependencies.findChatOrderTarget, findChatPendings, findChatOrdersOpenedSince, findProductIdsOfVariants,
    findProducts: (ids) => products.findProductsForReading(ids), findVariantStock,
    findWarehouse: async (orderId) => {
      if (!orderId) return withMainStock(async ({ scope }) => ok(scope[0]!));
      const place = await findOrderPlaces([orderId]);
      if (!place.success) return place;
      return place.data[0] ? ok(place.data[0].stockWarehouseId) : err({ code: "INVALID_STORED_DATA" as const, message: "The order has no warehouse" });
    },
    findLink: async (orderId) => {
      const url = await checkoutUrl(companyId, orderId);
      if (url.success) return url;
      return url.error.code === "SUBDOMAIN_REQUIRED" ? ok(null) : err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: url.error.message });
    },
    findCountryLanguage: () => findBuyerLanguage(companyId),
    clock: () => new Date(), pendingTtlMs: chatMessageDependencies.limits.pendingTtlMs,
  });
}

/** Writes the notice a message with a turn deserves; inside the caller's transaction, with the chat's contact locked. */
export function settleConfiguredNotice(messageId: ChatMessageId, decision: NoticeDecision) {
  return settleNotice(messageId, decision, { findNoticeState, isChangeNoticeArmed: isConfiguredChangeNoticeArmed, saveNoticeDecision, markLinkChangeNotice });
}

/** Whether the next change of this order is still to be told. */
export async function isConfiguredChangeNoticeArmed(orderId: OrderId) {
  const order = await findOrderAggregate(orderId, getCompanyId() as CompanyId);
  if (!order.success) return err({ code: order.error.code === "INVALID_ORDER" ? "INVALID_STORED_DATA" as const : order.error.code, message: order.error.message });
  if (!order.data) return ok(false);
  const facts = await findChangeNoticeFacts(orderId);
  return facts.success ? ok(isChangeNoticeArmed(order.data, facts.data)) : facts;
}

/** What «Pedido #N cambió» says about the money of a confirmed or paid order. */
async function findNoticeStanding(orderId: OrderId) {
  const order = await findOrderAggregate(orderId, getCompanyId() as CompanyId);
  if (!order.success) return err({ ...order.error, retryable: order.error.code === "PERSISTENCE_UNAVAILABLE" });
  if (!order.data) return ok(null);
  const standing = paymentStandingOf(order.data);
  return standing.success ? ok({ standing: standing.data, total: order.data.total }) : err({ ...standing.error, retryable: false });
}

/** Which of these messages still wait for their notice to be decided. */
export async function findConfiguredUndecidedNotices(messageIds: readonly ChatMessageId[]) {
  const undecided = new Set<ChatMessageId>();
  for (const messageId of messageIds) {
    const state = await findNoticeState(messageId);
    if (!state.success) return state;
    if (state.data?.decision?.kind === "undecided") undecided.add(messageId);
  }
  return ok(undecided as ReadonlySet<ChatMessageId>);
}

/** The link a reply carried, recorded for the order with no person behind it. */
export const recordConfiguredReplyLink = (input: Readonly<{ id: OrderLinkActionId; orderId: OrderId }>) =>
  recordReplyLink(input, { saveLinkAction, clock: () => new Date() });

const sellerError = (error: Readonly<{ code: string; message: string }>): SellerMessageError =>
  ({ code: error.code === "INVALID_STORED_DATA" ? "INVALID_STORED_DATA" : "PERSISTENCE_UNAVAILABLE", message: error.message });

/** What the open order, else the pendings, else the latest closed order of a chat amount to for a handover. */
async function readTakingPurchase(chatId: ChatId, windowStart: Date): Promise<Result<TakingPurchase, SellerMessageError>> {
  const state = await readConfiguredReplyState(chatId, []);
  if (!state.success) return err(sellerError(state.error));
  const { order, pendings, unrecognized, products: read } = state.data;
  const variantPendings = pendings.flatMap((pending) => (pending.subject.kind === "variant" ? [{ ...pending, productId: pending.subject.productId }] : []));
  const lineNames = order?.lines.map((line) => line.product) ?? [];
  const pendingNames = variantPendings.map(({ productId }) => read.get(productId)?.name ?? "").filter(Boolean);
  const shortLine = order?.lines.find((line) => line.undeducted > line.stock)?.productId;
  const shortPending = variantPendings.find((pending) => {
    const variants = read.get(pending.productId)?.variants.filter((variant) => Object.entries(pending.known).every(([name, value]) => variant.attributes[name] === value));
    return variants !== undefined && variants.length > 0 && variants.every((variant) => variant.stock < pending.quantity);
  })?.productId;
  const others = { lacking: pendingNames, leftOut: unrecognized > 0 || pendings.length - variantPendings.length > 1, withoutStock: shortLine ?? shortPending ?? null };
  const since = async (orderId: OrderId | null): Promise<Result<Date | null, SellerMessageError>> => {
    const opened = await findChatOrdersOpenedSince(chatId, windowStart);
    if (!opened.success) return err(sellerError(opened.error));
    if (!opened.data.some((other) => other.id !== orderId)) return ok(null);
    const first = orderId ? await findOrderFirstMessageAt(orderId) : ok(null);
    if (!first.success) return err(sellerError(first.error));
    const stored = await findChatPendings(chatId);
    if (!stored.success) return err(sellerError(stored.error));
    const alive = new Set(pendings.map(({ id }) => id));
    const times = await findMessageTimes(stored.data.pendings.filter(({ id }) => alive.has(id)).map(({ sourceMessageId }) => sourceMessageId));
    if (!times.success) return err(sellerError(times.error));
    const started = [...times.data.values(), ...(first.data ? [first.data] : [])].map((at) => at.getTime());
    return ok(started.length ? new Date(Math.min(...started)) : null);
  };
  if (order || variantPendings.length > 0 || pendings.length > 0 || unrecognized > 0) {
    const from = await since(order?.orderId ?? null);
    if (!from.success) return from;
    return ok({ orderId: order?.orderId ?? null, closed: false, hasPayment: order ? order.standing.kind !== "none" : false,
      products: [...lineNames, ...pendingNames], hasClearProduct: lineNames.length > 0 || variantPendings.length > 0, since: from.data, ...others });
  }
  const closing = await findOrderClosing();
  if (!closing.success) return err(sellerError(closing.error));
  const target = await chatMessageDependencies.findChatOrderTarget(chatId, closing.data);
  if (!target.success) return err(sellerError(target.error));
  const none = { products: [], lacking: [], leftOut: false, withoutStock: null };
  if (target.data.kind !== "closed") return ok({ ...none, orderId: null, closed: false, hasPayment: false, hasClearProduct: false, since: null });
  const closed = await findOrderAggregate(target.data.orderId, getCompanyId() as CompanyId);
  if (!closed.success) return err(sellerError(closed.error));
  const standing = closed.data ? paymentStandingOf(closed.data) : null;
  if (standing && !standing.success) return err({ code: "INVALID_STORED_DATA", message: standing.error.message });
  return ok({ ...none, orderId: target.data.orderId, closed: true, hasPayment: standing !== null && standing.data.kind !== "none",
    products: closed.data?.items.map((item) => item.productName) ?? [], hasClearProduct: true, since: null });
}

/** The handover's AI call, its words checked against the buyer's messages, with its trace: the fields found, never a word. */
async function readHandoverMessage(stages: ReaderStages | null | undefined, message: SellerMessage, input: HandoverInput,
  contextMessageIds: readonly ChatMessageId[], signal: AbortSignal):
  Promise<Result<HandoverAnswer, SellerMessageError>> {
  if (!stages) return err({ code: "AI_PROVIDER_UNAVAILABLE", message: "No reader is configured" });
  const startedAt = new Date();
  const deadline = chatMessageDependencies.createDeadline(chatMessageDependencies.limits.readingBudgetMs, { companyId: message.companyId, messageId: message.messageId }, signal);
  const read = await stages.readHandover(input, deadline);
  const call = read.success ? read.data.call : read.error.call;
  const saved = await saveMessageTrace({
    companyId: message.companyId, messageId: message.messageId, messageReceivedAt: message.receivedAt,
    expiresAt: new Date(message.receivedAt.getTime() + chatMessageDependencies.limits.traceRetentionDays * 86_400_000),
    startedAt, decidedAt: new Date(), queuedMs: Math.max(0, startedAt.getTime() - message.receivedAt.getTime()), shadowWaitMs: null, textState: "withheld",
    contextMessageIds, photo: null, quotes: [], decisions: [], shadow: null, costUsd: call?.costUsd ?? null,
    stages: call ? [{ call, input: { refs: [], productIds: [], productNames: [], candidateIds: [] },
      output: read.success ? storedHandover(read.data.value) : null, errorCode: read.success ? null : read.error.code }] : [],
  }, []);
  // The trace is secondary: its failure never repeats a paid call.
  if (!saved.success) log.warn({ event: "reader_trace_save_failed", companyId: message.companyId, messageId: message.messageId, errorCode: saved.error.code }, "reader_trace_save_failed");
  if (!read.success) return err({ code: "AI_PROVIDER_UNAVAILABLE", message: read.error.message });
  const { handsOver, words, language } = read.data.value;
  const buyerTexts = input.context.filter(({ from }) => from === "buyer").map(({ text }) => text);
  return ok({ handsOver, language, data: words === "unavailable" ? null : takenDataOf(words, buyerTexts) });
}

/** What `orders` gives `automatic-replies` to read a seller's message; built by the composition root. Calls run in the company's context. */
export function sellerOrderPorts(stages: ReaderStages | null | undefined = chatMessageDependencies.stages): SellerOrderPorts {
  return {
    readPurchase: readTakingPurchase,
    readHandover: (message, input, contextMessageIds, signal) => readHandoverMessage(stages, message, input, contextMessageIds, signal),
    startConditions: async (companyId) => {
      const methods = await companyPaymentMethods.offeredToBuyers(companyId);
      if (!methods.success) return err(sellerError(methods.error));
      const delivery = await deliverySettings.getOfferedDelivery(companyId);
      if (!delivery.success) return err(sellerError(delivery.error));
      const { settings, zones } = delivery.data;
      const offered = (method: "home" | "agency") => settings[method].enabled
        && zones.some((zone) => zone.enabled && zone.options.some((option) => option.enabled && option.method === method));
      return ok({
        hasPaymentMethod: methods.data.some((method) => method.method === "bank_transfer" || Boolean(method.phone)),
        hasDeliveryMethod: settings.store.enabled || offered("home") || offered("agency"),
      });
    },
    hasOutcome: async (messageId) => {
      const found = await findOutcome(messageId);
      return found.success ? ok(found.data !== null) : err(sellerError(found.error));
    },
    recordOutcome: async (messageId, outcomes) => {
      const recorded = await recordOutcome({ messageId, outcomes, createdAt: new Date() });
      return recorded.success ? ok(null) : err(sellerError(recorded.error));
    },
  };
}

/** The last change of the chat's waiting products and of the ones declined since `since`, which the seller can still bring back. */
export async function readLastPendingChange(chatId: ChatId, since: Date) {
  const stored = await findChatPendings(chatId);
  if (!stored.success) return stored;
  const resolutions = await findLiveResolutions(chatId, null, since);
  if (!resolutions.success) return resolutions;
  const changed = [...stored.data.pendings.map((pending) => pending.lastChangedAt),
    ...resolutions.data.filter((resolution) => resolution.kind === "declined").map((resolution) => resolution.createdAt)];
  return ok(changed.length > 0 ? new Date(Math.max(...changed.map((at) => at.getTime()))) : null);
}
/** How long a waiting product lives. */
export const chatPendingTtlMs = () => chatMessageDependencies.limits.pendingTtlMs;
