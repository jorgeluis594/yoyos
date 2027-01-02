import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { isOrderId } from "@core/src/features/orders/domain/order";
import { readOrderCheck, verifyCancellation, cancellationMessage, type CancelOrderActionError, type CancellationClientResult, type CancellationUiState } from "@core/src/features/orders/presentation/cancellation-client";
import { cancelOrderResponseSchema, type CancelOrderResponse } from "@shared/contracts/orders";
import type { PaymentDecisionResult } from "@core/src/features/orders/presentation/payment-decision-form";
import { StockDueNotice } from "@core/src/features/orders/presentation/stock-due-notice";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { type OrderLink } from "@core/src/features/orders/presentation/order-link";
import { catalogPublicationAnchor } from "@core/app/components/store-appearance-editor-actions";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { log, bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import { useTranslation } from "react-i18next";
import { randomUUID } from "node:crypto";
import { CountryPlaces } from "@core/app/components/places";
import { companyPath } from "@core/app/locale";
import { formatCurrency } from "@core/app/format-currency";
import { Form, useActionData, data, isRouteErrorResponse, useFetchers, useNavigation, useLoaderData, useRevalidator, useSubmit, type ClientActionFunctionArgs, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { deliverySettings, toDeliverySettingsResponse } from "@core/src/features/delivery-settings";
import { parseRatedDeliverySelection, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { Country } from "@shared/country";
import { orders } from "@core/src/features/orders/composition";
import { saleDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { orderTaxDocuments } from "@core/src/features/invoicing/sale-document-composition";
import { documentSendUrlOf } from "@core/src/features/invoicing/presentation/document-send-url";
import { toOrderTaxDocumentJson } from "@core/src/features/invoicing/presentation/order-tax-document-json";
import type { OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import { toSaleDocumentCardJson, type SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { useOrderSaleDocumentActions } from "@core/src/features/invoicing/presentation/order-sale-document-actions";
import { saveConfirmLabelOf } from "@core/src/features/invoicing/presentation/tax-submission-lock-label";
import { taxSubmissionCancelParts } from "@core/src/features/orders/presentation/sale-document-text";
import { sellerOf } from "@core/app/routes/invoicing-seller";
import { orderForSaleDocumentOf } from "@core/src/features/orders/domain/order-state-machine";
import { withSendUrl } from "@core/src/features/orders/presentation/checkout-link-json";
import { checkoutLinkOf } from "@core/src/features/orders/application/checkout-url";
import { toCurrentCustomerJson, toOrderAggregateJson } from "@core/src/features/orders/presentation/order-json";
import { findAskedByYoyos } from "@core/src/composition/asked-by-yoyos";
import { toOrderReviewJson } from "@core/src/features/orders/presentation/order-review-json";
import { orderDetailLoaderSchema, orderAggregateSchema, registerPaymentSchema } from "@shared/contracts/orders";
import { parseOrderRevision } from "@core/src/features/orders/domain/order-revisions";
import { parseOrderLineQuantity, type DeliveryEdit, type EditCustomerTarget, type OrderLineRequest } from "@core/src/features/orders/domain/order-edit";
import { parseCustomerDocument, type CustomerId, type FavoritePaymentMethodId } from "@core/src/features/customers/domain/customer";
import { checkOrderBilling } from "@shared/orders-billing";
import { parseBuyer } from "@core/src/features/orders/domain/checkout";
import type { EditOrderInput } from "@core/src/features/orders/application/edit-order";
import { orderRevisionsSchema } from "@shared/contracts/order-revisions";
import { dispatchRequestOf } from "@core/src/features/orders/domain/delivery-dispatch";
import type { DispatchDate } from "@shared/dispatch-date";
import { editOrderRequestSchema, editOrderResultSchema, orderLineCatalogSchema, type DiscountRefusalDetails, type EditOrderRequest } from "@core/src/features/orders/presentation/order-edit-schemas";
import type { OrderId, PaymentId, CompanyId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { toOrderPaymentMethodsJson } from "@core/src/features/orders/presentation/order-payment-methods-json";
import { usePaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import { OrderView, type ViewNotice } from "@core/src/features/orders/presentation/order-view";
import { clearSaleSaved, readSaleSaved, saleSavedText } from "@core/src/features/orders/presentation/new-sale-outcome";
import { changesSavedText, saveChangesOutcome, type SaveChangesResult } from "@core/src/features/orders/presentation/save-changes-outcome";
import { buildEditRequest, discardChanges, initialDraft, changedByOthers, inDoubtOutcome, invalidFields, refreshFromLoader, reloadAll, unsavedParts, type LoadedOrder, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { useUnsavedChangesGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import { resolvePublicImages } from "@core/src/shared/images";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import type { PageCrumb } from "@core/app/routes/private-layout";
import { DispatchLabelPrintDialog } from "@core/src/features/dispatch-labels/presentation/dispatch-label-print-dialog";
import { toPaymentChoice } from "@core/src/features/orders/presentation/payment-choice";
import type { Permission } from "@core/src/features/users";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { findUserNames } from "@core/src/features/users/composition";
import { openTicket, printTicketMutation } from "@core/src/features/in-store-sales/presentation/print-ticket";
import { canPreviewPdfInline } from "@core/src/shared/presentation/can-preview-pdf-inline";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { discountLimitOf } from "@core/app/lib/discount-limit";
import { sellingAccessOf } from "@core/src/features/orders/application/selling-access";
import { orderPlaceFor } from "@core/src/features/orders/presentation/order-place-json";
import type { ReadyAccess } from "@core/src/features/users";
import { salesTimeZone } from "@shared/orders-date";

/** The branch and warehouse the page names, only with the feature on. */
const placeOf = (orderId: OrderId, access: Pick<ReadyAccess, "features">) => orderPlaceFor(orderId, { readsBranches: true, features: access.features });

/** The stock of the lines, for the warnings: unknown (`null`) when the read fails or throws, because it never fails the page or the save. */
async function lineCatalogOf(order: OrderAggregate, entryPoint: "detail_loader" | "save_result") {
  try { return orderLineCatalogSchema.parse(await orders.lineCatalog(order, entryPoint)); }
  catch (cause) {
    log.warn({ event: "order_line_catalog_unavailable", orderId: order.id, entryPoint, errorCode: "INTERNAL_ERROR", variantCount: order.items.length, err: cause }, "order_line_catalog_unavailable");
    return null;
  }
}

/** The «Boleta o factura» card, read with the aggregate the page already has. Only this card fails when it cannot be read: `null` shows its own error, never «no tiene boleta». */
async function saleDocumentCardOf(order: OrderAggregate, context: LoaderFunctionArgs["context"]): Promise<SaleDocumentCardJson | null> {
  try {
    const forSaleDocument = orderForSaleDocumentOf(order);
    if (!forSaleDocument.success) return null;
    const card = await saleDocuments.readOrderSaleDocuments(sellerOf(context), forSaleDocument.data);
    if (card.success) return toSaleDocumentCardJson(card.data);
    log.warn({ event: "order_sale_document_card_unavailable", orderId: order.id, errorCode: card.error.code }, "order_sale_document_card_unavailable");
  } catch (cause) {
    log.warn({ event: "order_sale_document_card_unavailable", orderId: order.id, errorCode: "INTERNAL_ERROR", err: cause }, "order_sale_document_card_unavailable");
  }
  return null;
}

/** What Yoyos did by itself about the order's document. A read that fails shows the order without it. */
async function taxDocumentOf(orderId: OrderId, context: LoaderFunctionArgs["context"]): Promise<OrderTaxDocumentJson | null> {
  const { company } = context.get(privateUserContext);
  try {
    const found = await orderTaxDocuments.read(sellerOf(context), orderId, documentSendUrlOf({ name: company.name, language: orders.buyerLanguageOf(company.country) }));
    if (found.success) return toOrderTaxDocumentJson(found.data);
    log.warn({ event: "order_tax_document_unavailable", orderId, errorCode: found.error.code }, "order_tax_document_unavailable");
  } catch (cause) {
    log.warn({ event: "order_tax_document_unavailable", orderId, errorCode: "INTERNAL_ERROR", err: cause }, "order_tax_document_unavailable");
  }
  return null;
}

async function receiptUrlsOf(order: OrderAggregate) {
  const saleDocumentIds = new Map<string, string>();
  for (const payment of order.payments) {
    const imageId = payment.status === "reported" ? payment.data.receiptImageId : payment.status === "rejected" ? payment.data.report.receiptImageId
      : payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.receiptImageId : null;
    if (imageId) saleDocumentIds.set(payment.id, imageId);
  }
  const images = await resolvePublicImages([...saleDocumentIds.values()]);
  const urls = new Map(images.success ? images.data.images.map((image) => [image.id, image.url]) : []);
  const receiptUrls: Record<string, string> = {};
  for (const [paymentId, imageId] of saleDocumentIds) {
    const url = urls.get(imageId);
    if (url) receiptUrls[paymentId] = url;
  }
  return receiptUrls;
}

/** The name each confirmed or voided payment copied from its method, by payment id. A failed read shows today's labels instead of failing the page. */
async function paymentNamesOf(orderId: OrderId, seller: Parameters<typeof orders.readPaymentMethods>[1]): Promise<Record<string, string>> {
  try {
    const result = await orders.readPaymentMethods(orderId, seller);
    if (!result.success) {
      log.warn({ event: "order_payment_names_unavailable", orderId, errorCode: result.error.code }, "order_payment_names_unavailable");
      return {};
    }
    return Object.fromEntries(toOrderPaymentMethodsJson(result.data).payments.flatMap(payment => payment.paymentMethod ? [[payment.paymentId, payment.paymentMethod.name]] : []));
  } catch (cause) {
    log.warn({ event: "order_payment_names_unavailable", orderId, errorCode: "INTERNAL_ERROR", err: cause }, "order_payment_names_unavailable");
    return {};
  }
}

/** Who sold and who charged an order of the counter, `null` for any other. Names that cannot be read leave the order shown without them. */
async function inStoreOf(order: OrderAggregate) {
  if (!order.inStore) return null;
  const names = await findUserNames([...(order.sellerId ? [order.sellerId] : []), order.inStore.cashierId]);
  if (!names.success) log.warn({ event: "order_in_store_names_unavailable", orderId: order.id, errorCode: names.error.code }, "order_in_store_names_unavailable");
  const nameOf = (userId: string | null) => names.success && userId ? names.data.get(userId) ?? null : null;
  return { sellerName: nameOf(order.sellerId), cashierName: nameOf(order.inStore.cashierId) };
}

export async function loader({ params, context, request }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.view");
  const access = context.get(privateUserContext);
  const result = await orders.getAggregate((params.orderId ?? "") as OrderId,
    { companyId: access.company.id, userId: access.user.id });
  if (!result.success) throw new Response(result.error.message, { status: result.error.code === "ORDER_NOT_FOUND" ? 404 : result.error.code === "INVALID_ORDER" ? 400 : 503 });
  const order = result.data;
  const pathname = new URL(request.url).pathname;
  const can = (permission: Permission) => access.permissions.includes(permission);
  // Only who configures the store gets the links that lead to its settings.
  const settingsLink = (target: string) => can("settings.manage") ? companyPath(pathname, access.company.country, target) : null;
  const appearance = settingsLink("/settings/store-appearance");
  const appearancePath = appearance === null ? null : `${appearance}#${catalogPublicationAnchor}`;
  // The aggregate comes first: the line catalog needs its variants. The rest reads in parallel.
  const seller = { companyId: access.company.id, userId: access.user.id };
  const [described, receiptUrls, settings, link, lineCatalog, review, paymentNames, saleDocumentCard, currentCustomer, inStore, taxDocument] = await Promise.all([
    orders.describeStockDue([order]), receiptUrlsOf(order), deliverySettings.get({ companyId: access.company.id, userId: access.user.id }),
    orderLink(order, access.company, appearancePath), lineCatalogOf(order, "detail_loader"), orders.loadOrderReview({ orderId: order.id }, seller, findAskedByYoyos), paymentNamesOf(order.id, seller),
    saleDocumentCardOf(order, context), orders.readCustomer(order.id, seller), inStoreOf(order),
    can("sale_documents.issue") ? taxDocumentOf(order.id, context) : null,
  ]);
  if (!described.success) throw new Response(described.error.message, { status: 503 });
  // The review loads with the detail and fails with it, like the message rows it shows.
  if (!review.success) throw new Response(review.error.message, { status: 503 });
  // «Datos actuales del cliente» and Editar cliente need the customer the order is tied to now.
  if (!currentCustomer.success) throw new Response(currentCustomer.error.message, { status: currentCustomer.error.code === "ORDER_NOT_FOUND" ? 404 : 503 });
  const place = await placeOf(order.id, access);
  return { ...orderDetailLoaderSchema.parse({ order: toOrderAggregateJson(order, described.data.get(order.id) ?? null, { discounts: true, dispatch: true, inStore: false, additions: true, authors: true, place }), base: companyPath(pathname, access.company.country, "/orders"),
    manualPaymentId: randomUUID(), receiptUrls }),
    revisions: orderRevisionsSchema.parse(orders.revisions(order)), lineCatalog,
    settings: settings.success ? toDeliverySettingsResponse(settings.data) : null,
    settingsPath: settingsLink("/settings/delivery"),
    paymentNames, paymentSettingsPath: settingsLink("/settings/payments"),
    link, review: toOrderReviewJson(review.data), customer: toCurrentCustomerJson(currentCustomer.data.customer),
    userName: access.user.name, country: access.company.country,
    discountLimit: await discountLimitOf(access),
    saleDocumentCard, taxDocument, saleDocumentsPath: `${companyPath(pathname, access.company.country, "/orders")}/${order.id}/sale-documents`,
    salesNotePath: `${companyPath(pathname, access.company.country, "/orders")}/${order.id}/sales-note`, invoicingSettingsPath: settingsLink("/settings/invoicing"),
    inStore, canCancel: can("orders.cancel"), canVoidPayments: can("payments.void"), canCreateProducts: can("products.manage"), canChangeSender: can("settings.manage") };
}

/** The link is built here from the company's current subdomain, so the page needs no request of its own to show it. A cancelled order has none. */
async function orderLink(order: OrderAggregate, company: Readonly<{ id: string; name: string; country: Country }>, appearancePath: string | null): Promise<OrderLink> {
  const companyId = company.id as CompanyId;
  if (order.cancelled || !order.checkoutEnabledAt) return { kind: "unavailable" };
  const url = await orders.checkoutUrl(companyId, order.id).catch((cause: unknown) => {
    log.error({ event: "order_checkout_link_unavailable", companyId, orderNumber: order.number, errorCode: "INTERNAL_ERROR", err: cause }, "Unable to build the order link");
    return null;
  });
  // Which order shows which link lives in `checkoutLinkOf`, shared with GET /aggregate; «unknown» is this card's «unavailable».
  const state = withSendUrl(checkoutLinkOf(order, url), order, { name: company.name, language: orders.buyerLanguageOf(company.country) });
  if (state.kind === "ready") return state;
  if (state.kind === "subdomain_required") return { kind: "subdomain_required", appearancePath };
  if (url !== null && !url.success) log.error({ event: "order_checkout_link_unavailable", companyId, orderNumber: order.number, errorCode: url.error.code }, "Unable to build the order link");
  return { kind: "unavailable" };
}

type SaveChangesFailure = Readonly<{ operation: "save_changes"; code: string; parts?: readonly string[]; variantId?: string; currentPrice?: unknown; customer?: Readonly<{ id: string; name: string | null }> }> & DiscountRefusalDetails;
const refused = (code: string, extra: object = {}) => ({ operation: "save_changes" as const, code, ...extra });

/** The customer target of Editar cliente with its brands: the picked id, and the typed personal document through the same parser as the customers feature. */
function editTargetOf(target: NonNullable<NonNullable<EditOrderRequest["customer"]>["target"]>): EditCustomerTarget | null {
  if (target.kind === "existing") return { kind: "existing", customerId: target.customerId as CustomerId };
  if (target.document === null) return { kind: "new", document: null };
  const document = parseCustomerDocument(target.document);
  return document.success ? { kind: "new", document: document.data } : null;
}

/** The request's brands: quantities, revisions, the buyer and the delivery selection. A malformed value is an invalid request, never a thrown error. */
function editInputOf(orderId: OrderId, body: EditOrderRequest): EditOrderInput | null {
  const input: { -readonly [K in keyof EditOrderInput]: EditOrderInput[K] } = { orderId };
  if (body.items) {
    const base = parseOrderRevision(body.items.base);
    const lines: OrderLineRequest[] = [];
    for (const line of body.items.lines) {
      const quantity = parseOrderLineQuantity(line.quantity);
      if (!quantity.success) return null;
      lines.push({ variantId: line.variantId as VariantId, quantity: quantity.data, ...line.discount !== undefined ? { discount: line.discount } : {} });
    }
    const [first, ...rest] = lines;
    if (!base.success || !first) return null;
    input.items = { base: base.data, lines: [first, ...rest], ...body.items.orderDiscount !== undefined ? { orderDiscount: body.items.orderDiscount } : {} };
  }
  if (body.customer) {
    const base = parseOrderRevision(body.customer.base);
    const value = body.customer.value === null ? null : parseBuyer(body.customer.value);
    if (!base.success || (value !== null && !value.success)) return null;
    // The billing data must pass the same rule the form explains; a typed address is optional.
    const billing = body.customer.billing ? checkOrderBilling({ ...body.customer.billing, address: body.customer.billing.address ?? "" }) : null;
    if (billing !== null && (!billing.success || billing.data === null)) return null;
    const target = body.customer.target ? editTargetOf(body.customer.target) : undefined;
    if (target === null) return null;
    input.customer = { base: base.data, value: value === null ? null : value.success ? value.data : null,
      ...(body.customer.billing === undefined ? {} : { billing: billing === null ? null : billing.data }), ...(target ? { target } : {}),
      ...(body.customer.favoritePaymentMethodId === undefined ? {} : { favoritePaymentMethodId: body.customer.favoritePaymentMethodId as FavoritePaymentMethodId | null }) };
  }
  if (body.delivery) {
    const base = parseOrderRevision(body.delivery.base);
    if (!base.success) return null;
    const { change, dispatch } = body.delivery;
    const stated = dispatch ? { dispatch: dispatchRequestOf(dispatch.day as DispatchDate | null) } : {};
    if (!change) input.delivery = { base: base.data, ...stated };
    else if (change.kind === "amend") input.delivery = { base: base.data, ...stated, change: { kind: "amend", amendment: change.amendment } satisfies DeliveryEdit };
    else {
      const selection = parseRatedDeliverySelection(change.selection);
      if (!selection.success) return null;
      input.delivery = { base: base.data, ...stated, change: { kind: "replace", selection: selection.data, expectedPrice: change.expectedPrice } };
    }
  }
  if (body.freeDeliveryLoss) input.freeDeliveryLoss = body.freeDeliveryLoss;
  return input;
}

/** **Guardar cambios**: the final state of the parts the seller edited, applied by core under the order lock. Known refusals are data, like every other operation of this route. */
async function saveChangesAction({ params, request, context }: ActionFunctionArgs) {
  const id = z.uuid().safeParse(params.orderId);
  let raw: unknown;
  try { raw = await request.json(); } catch { return refused("INVALID_INPUT"); }
  const parsed = editOrderRequestSchema.safeParse(raw);
  if (!id.success || !parsed.success) return refused("INVALID_INPUT");
  const input = editInputOf(id.data as OrderId, parsed.data);
  if (!input) return refused("INVALID_INPUT");
  const access = context.get(privateUserContext);
  try {
    const result = await orders.edit(input, sellingAccessOf(access));
    if (!result.success) {
      const error = result.error;
      return refused(error.code, { ...(error.code === "ORDER_CHANGED" ? { parts: error.parts } : {}), ...(error.code === "VARIANT_NOT_FOUND" ? { variantId: error.variantId } : {}),
        ...(error.code === "PHONE_BELONGS_TO_OTHER_CUSTOMER" ? { customer: error.customer } : {}),
        ...(error.code === "TOTAL_CHANGED" && "currentPrice" in error ? { currentPrice: error.currentPrice } : {}),
        ...(error.code === "SELLER_DISCOUNT_LIMIT" ? { cause: error.cause, maximum: error.maximum, discounts: error.discounts } : {}),
        ...(error.code === "FREE_DELIVERY_LOST" ? { reason: error.reason, minimum: error.minimum, products: error.products, deliveryCharge: error.deliveryCharge, total: error.total } : {}) } satisfies Omit<SaveChangesFailure, "operation" | "code">);
    }
    // After the commit and outside the lock, so the stock warnings reflect the new stock; an unreadable stock never turns a saved order into an error.
    const lineCatalog = await lineCatalogOf(result.data.order, "save_result");
    return { operation: "save_changes" as const, ...editOrderResultSchema.parse({ order: toOrderAggregateJson(result.data.order, result.data.stockDue, { discounts: true, dispatch: true, inStore: false, additions: true, authors: true, place: await placeOf(result.data.order.id, access) }), revisions: orders.revisions(result.data.order),
      lineCatalog, applied: result.data.applied }) };
  } catch (cause) {
    log.error({ event: "order_edit_request_failed", operation: "edit_order", entryPoint: "web_action", orderId: id.data, userId: access.user.id, errorCode: "INTERNAL_ERROR", err: cause }, "Unable to handle order edit request");
    return refused("PERSISTENCE_UNAVAILABLE");
  }
}

/** A decision on a payment that somebody else already reviewed reads «Este pago ya fue revisado.» in every client. */
function paymentErrorCode(code: string) {
  return code === "PAYMENT_CONFLICT" || code === "INVALID_TRANSITION" ? "ALREADY_REVIEWED" : code;
}

/** The top bar's breadcrumb ends with «Pedido #N»: the page itself has no breadcrumb. */
export const handle: { crumb: PageCrumb } = { crumb: (data, t) => typeof data === "object" && data !== null && "order" in data && typeof data.order === "object" && data.order !== null && "number" in data.order
  && typeof data.order.number === "number" ? t("orders.orderNumber", { number: data.order.number }) : null };

export const headers = () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });

export type CancelOrderActionResult = Readonly<{ operation: "cancel"; result: Result<CancelOrderResponse, CancelOrderActionError> }>;

export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  if (request.headers.get("content-type")?.includes("application/json")) {
    // A lost answer is resolved by the view, which compares the order it re-reads with what it sent; 503 keeps the router from revalidating loaders that would fail too.
    try { return await serverAction<typeof action>(); }
    catch (cause) {
      const lost = lostResponse(cause);
      if (!lost) throw cause;
      return data({ operation: "save_changes" as const, lost }, { status: lostResponseStatus });
    }
  }
  const operation = (await request.clone().formData()).get("operation");
  if (operation === "confirm" || operation === "reject" || operation === "void") {
    // A lost response leaves the decision unknown: the card reloads and the seller repeats it, which never records a second payment.
    try { return await serverAction<typeof action>(); }
    catch (cause) {
      if (cause instanceof Response || isRouteErrorResponse(cause)) throw cause;
      return { url: null, success: false, error: "NO_RESPONSE" } as const;
    }
  }
  if (operation !== "cancel") return serverAction<typeof action>();
  // The view reads the order to confirm or verify what came of it.
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (cause instanceof Response || isRouteErrorResponse(cause)) throw cause;
    return { operation: "cancel", lost: true } as const;
  }
}

/** The failures of a cancellation after which the order itself says what happened. */
const verifiedByReading = ["INVALID_TRANSITION", "PERSISTENCE_UNAVAILABLE", "INTERNAL_ERROR"];

const revalidatedRefusals = ["DELIVERY_LOCKED", "ORDER_CANCELLED", "CUSTOMER_REQUIRED"];

export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult: unknown; defaultShouldRevalidate: boolean }) {
  // The save's own answer is the new state; only the refusals that mean the order moved on reload it.
  if (actionResult && typeof actionResult === "object" && "operation" in actionResult && actionResult.operation === "save_changes")
    return "code" in actionResult && typeof actionResult.code === "string" && revalidatedRefusals.includes(actionResult.code);
  // A tap that meets short stock means the screen was stale: the order reloads to show the notice and the disabled buttons.
  if (actionResult && typeof actionResult === "object" && "operation" in actionResult && (actionResult.operation === "ship" || actionResult.operation === "deliver")
    && "error" in actionResult && actionResult.error === "INSUFFICIENT_STOCK") return true;
  // The view reads the order itself after a cancellation; a loader that fails would replace the page.
  return actionResult && typeof actionResult === "object" && "operation" in actionResult && actionResult.operation === "cancel"
    ? false : defaultShouldRevalidate;
}

/** Without an operation name, the form registers or reads a payment. */
function operationPermission(operation: FormDataEntryValue | null): Permission {
  if (operation === "cancel") return "orders.cancel";
  if (operation === "void") return "payments.void";
  return operation === "ship" || operation === "deliver" ? "orders.dispatch" : "payments.record";
}

export async function action({ params, context, request }: ActionFunctionArgs) {
  if (request.headers.get("content-type")?.includes("application/json")) {
    requireActionPermission(context, request, "orders.sell");
    return saveChangesAction({ params, context, request } as ActionFunctionArgs);
  }
  const access = context.get(privateUserContext);
  const id = z.uuid().safeParse(params.orderId);
  const fields = await request.formData();
  const operation = fields.get("operation");
  requireActionPermission(context, request, operationPermission(operation));
  if (operation === "cancel") {
    const orderId = params.orderId ?? "";
    if (!isOrderId(orderId)) return { operation: "cancel", result: err({ code: "INVALID_INPUT", message: "Invalid order ID" }) } satisfies CancelOrderActionResult;
    try {
      const result = await orders.cancel(orderId, { companyId: access.company.id, userId: access.user.id });
      return { operation: "cancel", result: result.success ? ok(cancelOrderResponseSchema.parse(toOrderAggregateJson(result.data, null, { discounts: true, dispatch: true, inStore: false, additions: true, authors: true, place: await placeOf(result.data.id, access) }))) : result } satisfies CancelOrderActionResult;
    } catch (cause) {
      log.error({ event: "order_cancellation_request_failed", orderId, err: cause }, "Unable to cancel order");
      return { operation: "cancel", result: err({ code: "INTERNAL_ERROR", message: "Cancellation could not be confirmed" }) } satisfies CancelOrderActionResult;
    }
  }
  if (!id.success || ([...fields].length !== 0 && operation !== "confirm" && operation !== "void" && operation !== "reject" && operation !== "ship" && operation !== "deliver")) {
    bindRequestOperation({ outcome: "invalid_input" });
    return data({ url: null, success: false, error: true }, { status: 422, headers: headers() });
  }
  if (operation === "ship" || operation === "deliver") {
    try {
      const result = await orders[operation](id.data as OrderId, { companyId: access.company.id, userId: access.user.id });
      return { operation, url: null, success: result.success, error: result.success ? false : result.error.code } as const;
    } catch (cause) {
      log.error({ event: "order_fulfillment_request_failed", operation, orderId: id.data, err: cause }, "Unable to fulfill order");
      return { operation, url: null, success: false, error: "INTERNAL_ERROR" } as const;
    }
  }
  if ([...fields].length !== 0) {
    const paymentId = z.uuid().safeParse(fields.get("paymentId"));
    if (!paymentId.success) return { url: null, success: false, error: "INVALID_INPUT" };
    const seller = { companyId: access.company.id, userId: access.user.id };
    if (operation === "void") {
      const result = await orders.voidPayment({ orderId: id.data as OrderId, paymentId: paymentId.data as PaymentId }, seller);
      return result.success ? { url: null, success: true, error: false } : { url: null, success: false, error: paymentErrorCode(result.error.code) };
    }
    try {
      if (operation === "reject") {
        const reason = z.string().max(1000).nullable().safeParse(fields.get("reason"));
        if (!reason.success) return { url: null, success: false, error: "INVALID_INPUT" };
        const result = await orders.rejectPayment({ orderId: id.data as OrderId, paymentId: paymentId.data as PaymentId, reason: reason.data }, seller);
        if (!result.success) return { url: null, success: false, error: paymentErrorCode(result.error.code) };
        const described = await orders.describeStockDue([result.data.order]);
        if (!described.success) return { url: null, success: false, error: paymentErrorCode(described.error.code) };
        return { url: null, success: true, error: false, order: orderAggregateSchema.parse(toOrderAggregateJson(result.data.order, described.data.get(result.data.order.id) ?? null, { discounts: true, dispatch: true, inStore: false, additions: true, authors: true, place: await placeOf(result.data.order.id, access) })) };
      }
      const parsed = registerPaymentSchema.safeParse({ paymentId: paymentId.data, source: fields.get("source"),
        amount: { amount: Number(fields.get("amount")), currency: fields.get("currency") },
        ...fields.get("paymentMethodId") !== null ? { paymentMethodId: fields.get("paymentMethodId") } : { method: fields.get("method"), walletProvider: fields.get("walletProvider") ?? undefined },
        deductStockIfPartial: fields.get("deductStockIfPartial") === "on" });
      if (!parsed.success) return { url: null, success: false, error: "INVALID_INPUT" };
      const result = await orders.registerPayment({ orderId: id.data as OrderId, paymentId: parsed.data.paymentId as PaymentId, source: parsed.data.source,
        amount: parsed.data.amount, choice: toPaymentChoice(parsed.data), deductStockIfPartial: parsed.data.deductStockIfPartial }, seller);
      if (!result.success) return { url: null, success: false, error: paymentErrorCode(result.error.code), ...(result.error.code === "PAYMENT_EXCEEDS_BALANCE" ? { balanceDue: result.error.balanceDue } : {}) };
      return { url: null, success: true, error: false, recorded: true, order: orderAggregateSchema.parse(toOrderAggregateJson(result.data.order, result.data.stockDue, { discounts: true, dispatch: true, inStore: false, additions: true, authors: true, place: await placeOf(result.data.order.id, access) })) };
    } catch (cause) {
      log.error({ event: "order_payment_request_failed", operation, orderId: id.data, userId: access.user.id, errorCode: "INTERNAL_ERROR", err: cause }, "Unable to handle payment decision");
      return { url: null, success: false, error: "INTERNAL_ERROR" };
    }
  }
  bindRequestOperation({ outcome: "invalid_input" });
  return data({ url: null, success: false, error: true }, { status: 422, headers: headers() });
}

type Loaded = ReturnType<typeof useLoaderData<typeof loader>>;
const loadedOf = ({ order, revisions, lineCatalog }: Loaded): LoadedOrder => ({ order, revisions, lineCatalog });
const isSaveResult = (value: unknown): value is SaveChangesResult => typeof value === "object" && value !== null && "operation" in value && value.operation === "save_changes";
type Doubt = "checking" | "failed" | null;
type OnLoad = "refresh" | "reloadAll";

export default function OrderDetail() {
  const loaded = useLoaderData<typeof loader>();
  return <CountryPlaces country={loaded.country}><OrderDetailView key={loaded.order.id} loaded={loaded} /></CountryPlaces>;
}

function OrderDetailView({ loaded }: Readonly<{ loaded: Loaded }>) {
  const { t, i18n } = useTranslation();
  const { base, manualPaymentId, receiptUrls, settings, settingsPath, paymentNames, paymentSettingsPath, link, saleDocumentsPath, salesNotePath, invoicingSettingsPath, canCancel, canVoidPayments, canCreateProducts, canChangeSender } = loaded;
  const paymentMethods = usePaymentMethods();
  const saleDocumentCard = loaded.saleDocumentCard as SaleDocumentCardJson | null;
  const rawAction = useActionData<typeof clientAction>();
  const submit = useSubmit();
  const revalidator = useRevalidator();
  const queryClient = useQueryClient();
  const navigation = useNavigation();
  const fetchers = useFetchers();
  const [state, setState] = useState<OrderViewState>(() => initialDraft({ kind: "saved", ...loadedOf(loaded) }));
  const [notice, setNotice] = useState<ViewNotice | null>(() => {
    const mark = readSaleSaved(loaded.order.id);
    return mark ? { kind: "success", text: saleSavedText(mark.shownTotal, loaded.order.total, { t, formatMoney: (money) => formatCurrency(money.amount, money.currency, i18n.language) }) } : null;
  });
  const [headingFocus, setHeadingFocus] = useState(() => readSaleSaved(loaded.order.id) ? 1 : 0);
  const [attempts, setAttempts] = useState(0);
  const [unavailableVariantId, setUnavailableVariantId] = useState<string | null>(null);
  const [doubt, setDoubt] = useState<Doubt>(null);
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  const [onLoad, setOnLoad] = useState<OnLoad>("refresh");
  const [seenLoaded, setSeenLoaded] = useState(loaded);
  const [seenAction, setSeenAction] = useState(rawAction);
  const [printOpen, setPrintOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const ticket = useMutation(printTicketMutation);
  const money = (amount: { amount: number; currency: string }) => formatCurrency(amount.amount, amount.currency, i18n.language);
  const order = state.loaded?.order ?? loaded.order;
  const saveContext = { t, formatMoney: money };

  // The sale this view came from announces itself once; the mark is not read again.
  useEffect(() => { clearSaleSaved(loaded.order.id); }, [loaded.order.id]);

  // Both the action's answer and a revalidation can arrive in the same render, the answer first: a reload the seller asked for says how the loader's data is taken.
  if (rawAction !== seenAction || seenLoaded !== loaded) {
    let next = state;
    let mode = onLoad;
    if (rawAction !== seenAction) {
      setSeenAction(rawAction);
      if (isSaveResult(rawAction)) {
        const outcome = saveChangesOutcome(state, rawAction, saveContext);
        next = outcome.state;
        setNotice(outcome.notice);
        setUnavailableVariantId(outcome.unavailableVariantId);
        setDoubt(outcome.check ? "checking" : null);
        if (outcome.focusHeading) setHeadingFocus(headingFocus + 1);
        if (outcome.bumpCatalog) setCatalogEpoch(catalogEpoch + 1);
        if ("applied" in rawAction) setAttempts(0);
      }
    }
    // A new loader answer (a payment action, a fulfillment, a reload the seller asked for) moves only what has no unsaved edits, unless the seller chose otherwise.
    if (seenLoaded !== loaded) {
      const fresh = loadedOf(loaded);
      setSeenLoaded(loaded);
      next = mode === "reloadAll" ? reloadAll(next, fresh) : refreshFromLoader(next, fresh);
      mode = "refresh";
      setCatalogEpoch(catalogEpoch + 1);
    }
    setOnLoad(mode);
    if (next !== state) setState(next);
  }

  // A lost answer is resolved by reading the order and comparing it with what was sent.
  // It is compared with what was sent: edits typed while the check runs must not turn «applied» into «changed».
  const latest = useRef(state);
  const sent = useRef<OrderViewState | null>(null);
  useEffect(() => { latest.current = state; });
  const orderId = loaded.order.id;
  useEffect(() => {
    if (doubt !== "checking") return;
    let current = true;
    void readOrderCheck(queryClient, orderId, "edit").then((found) => {
      if (!current) return;
      const pinned = sent.current ?? latest.current;
      if (!found.success || pinned.base === null) { setDoubt("failed"); return; }
      const outcome = inDoubtOutcome(found.data, pinned.draft, pinned.base);
      setDoubt(null);
      if (outcome === "applied") {
        setNotice({ kind: "success", text: changesSavedText(pinned, found.data, { t, formatMoney: (money) => formatCurrency(money.amount, money.currency, i18n.language) }, changedByOthers(found.data, pinned.draft, pinned.base)) });
        setHeadingFocus((count) => count + 1);
        void revalidator.revalidate();
      } else setNotice(outcome === "changed" ? { kind: "conflict" } : null);
    });
    return () => { current = false; };
  }, [doubt, orderId, queryClient, revalidator, t, i18n.language]);

  const unsaved = unsavedParts(state).length > 0;
  const guard = useUnsavedChangesGuard({ dirty: unsaved, inDoubt: doubt !== null });
  const saving = navigation.state !== "idle" && navigation.formData === undefined && navigation.json !== undefined;
  // What came of the last cancellation: the answer of the action, completed by a read of the order.
  const cancelAnswer = rawAction && "operation" in rawAction && rawAction.operation === "cancel" ? rawAction : undefined;
  const [settled, setSettled] = useState<Readonly<{ answer: unknown; result: CancellationClientResult }>>();
  const [checking, setChecking] = useState(false);
  const unverified = { code: "INTERNAL_ERROR", message: "Check current state before retrying" } as const;
  async function cancellationOf(answer: NonNullable<typeof cancelAnswer>): Promise<CancellationClientResult> {
    const result = "lost" in answer ? undefined : answer.result;
    if (result && !result.success && !verifiedByReading.includes(result.error.code)) return { operation: "cancellation", orderId, outcome: { kind: "failed", error: result.error } };
    const found = await readOrderCheck(queryClient, orderId, "cancellation");
    if (!result?.success) return verifyCancellation(orderId, result?.error ?? unverified, found);
    const read = found.success && found.data.cancelled;
    return { operation: "cancellation", orderId, outcome: { kind: "confirmed", order: read ? found.data : result.data, refreshFailed: !read } };
  }
  useEffect(() => {
    if (!cancelAnswer) return;
    let current = true;
    void cancellationOf(cancelAnswer).then((result) => { if (current) setSettled({ answer: cancelAnswer, result }); });
    return () => { current = false; };
  }, [cancelAnswer]); // eslint-disable-line react-hooks/exhaustive-deps
  /** **Comprobar** only reads. */
  async function checkCancellation() {
    setChecking(true);
    const result = verifyCancellation(orderId, unverified, await readOrderCheck(queryClient, orderId, "cancellation"));
    setSettled({ answer: cancelAnswer, result });
    setChecking(false);
  }
  const settling = cancelAnswer !== undefined && settled?.answer !== cancelAnswer;
  const cancellation = cancelAnswer && !settling ? settled?.result : undefined;
  const actionData = rawAction && "operation" in rawAction && (rawAction.operation === "cancel" || rawAction.operation === "save_changes") ? undefined : rawAction;
  const fulfillment = actionData && "operation" in actionData && (actionData.operation === "ship" || actionData.operation === "deliver") ? actionData : undefined;
  const voidResult = useMemo<PaymentDecisionResult | undefined>(() => actionData && !("operation" in actionData) ? { success: actionData.success, error: actionData.error === false ? false : String(actionData.error), ...("balanceDue" in actionData ? { balanceDue: actionData.balanceDue } : {}) } : undefined, [actionData]);
  const cancellationState: CancellationUiState = navigation.state !== "idle" && navigation.formData?.get("operation") === "cancel"
      || (settling && "result" in cancelAnswer && cancelAnswer.result.success)
    ? { kind: "submitting", orderId: order.id }
    : settling || checking ? { kind: "verifying", orderId: order.id }
    : cancellation?.outcome.kind === "uncertain" ? { kind: "uncertain", orderId: order.id, cause: cancellation.outcome.cause }
    : cancellation?.outcome.kind === "failed" ? { kind: "failed", error: cancellation.outcome.error } : { kind: "idle" };
  const busy = settling || checking || navigation.state !== "idle" || fetchers.some(fetcher => fetcher.state !== "idle");
  const needsCheck = cancellationState.kind === "uncertain" || (cancellation?.outcome.kind === "failed" && cancellation.outcome.refreshFailed);
  const blocked = busy || !!needsCheck || doubt !== null;
  const date = (value: string) => new Intl.DateTimeFormat(i18n.language === "pt" ? "pt-BR" : "es-PE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: salesTimeZone }).format(new Date(value));

  // A confirmed cancellation answers with the cancelled order: every part loads it, and the edits (blocked while there were any) are gone.
  const cancelledOrder = cancellation?.outcome.kind === "confirmed" ? cancellation.outcome.order : cancellation?.outcome.kind === "failed" ? cancellation.outcome.order : undefined;
  // A failed one that found the order moved on (shipped meanwhile) answers the order it read: the parts without edits take it.
  if (cancelledOrder && state.loaded && state.loaded.order !== cancelledOrder) {
    const fresh = { order: cancelledOrder, revisions: state.loaded.revisions, lineCatalog: cancelledOrder.cancelled ? null : state.loaded.lineCatalog };
    setState(cancelledOrder.cancelled ? reloadAll(state, fresh) : refreshFromLoader(state, fresh));
  }

  function edit(next: OrderViewState) {
    setState(next);
    // What the delivery form learns from its quotation is not an edit: the result of the last save stays.
    if (unsavedParts(next).length > 0) setNotice((current) => current?.kind === "success" ? null : current);
  }

  function send(next: OrderViewState, freeDeliveryLoss: "refuse" | "accept" = "refuse") {
    const request = buildEditRequest(next, freeDeliveryLoss);
    if (!request.success) return;
    setNotice(null);
    setUnavailableVariantId(null);
    sent.current = next;
    submit(request.data, { method: "post", encType: "application/json" });
  }

  function save() {
    // A refusal of the previous attempt does not stay next to a new one.
    if (invalidFields(state).length > 0) { setNotice(null); setAttempts((count) => count + 1); return; }
    send(state);
  }

  function discard() {
    setState(discardChanges(state));
    setAttempts(0);
    setNotice(null);
    setUnavailableVariantId(null);
  }

  function reload() {
    setOnLoad("reloadAll");
    setNotice(null);
    setAttempts(0);
    setUnavailableVariantId(null);
    void revalidator.revalidate();
  }

  // The cancel note and the save confirmation name the live document; an order whose card could not be read has the generic text.
  const taxSubmissionLock = saveConfirmLabelOf(order.taxSubmissionLock, saleDocumentCard);
  const saleDocument = useOrderSaleDocumentActions({ card: saleDocumentCard, orderId: order.id, saleDocumentsPath, salesNotePath, customerName: order.buyer?.name?.trim() ?? "", orderCancelled: order.cancelled, settingsHref: invoicingSettingsPath,
    money: (amount) => formatCurrency(amount, order.total.currency, i18n.language), onChange: () => void revalidator.revalidate(),
    taxDocument: loaded.taxDocument,
    payments: { confirmed: order.paidAmount.amount, total: order.total.amount }, deliveryUndefined: order.delivery === null && !loaded.inStore, billing: order.billing ?? null });

  const underHeader = <div className="flex flex-col gap-4 empty:hidden">
    {!order.cancelled && <StockDueNotice order={order} />}
    {ticket.isError && <Alert variant="destructive"><AlertDescription>{t("orderSaved.header.ticketFailed")}</AlertDescription></Alert>}
    <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("orderCancellation.confirm")}</DialogTitle><DialogDescription>{t(order.stockDeducted ? "orderCancellation.effectsWithStock" : "orderCancellation.effects")}</DialogDescription>
          {order.taxSubmissionLock && <TaxSubmissionCancelNote note={taxSubmissionCancelParts(t, taxSubmissionLock)} />}</DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>{t("orderCancellation.keep")}</Button>
          <Form method="post" onSubmit={event => { if (blocked) event.preventDefault(); else setCancelOpen(false); }}>
            <input type="hidden" name="operation" value="cancel" /><Button type="submit" variant="destructive" disabled={blocked}>{t("orderCancellation.cancel")}</Button>
          </Form>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <DispatchLabelPrintDialog open={printOpen} onOpenChange={setPrintOpen} orderIds={[order.id]} orderNumber={order.number} canChangeSender={canChangeSender} />
    {!order.cancelled && (cancellationState.kind === "submitting" || cancellationState.kind === "verifying") && <Alert><AlertDescription>{t(`orderCancellation.${cancellationState.kind}`)}</AlertDescription></Alert>}
    {!order.cancelled && cancellationState.kind === "failed" && <Alert variant="destructive"><AlertDescription>{t(`orderCancellation.${cancellationMessage[cancellationState.error.code]}`)}</AlertDescription></Alert>}
    {!order.cancelled && needsCheck && <div className="flex flex-col gap-3"><Alert variant="destructive"><AlertDescription>{t(cancellationState.kind === "uncertain" ? "orderCancellation.uncertain" : "orderCancellation.stateRefreshFailed")}</AlertDescription></Alert><Button type="button" className="self-start" disabled={busy} onClick={() => void checkCancellation()}>{t("orderCancellation.check")}</Button></div>}
    {cancellation?.outcome.kind === "confirmed" && cancellation.outcome.refreshFailed && <Alert variant="destructive"><AlertDescription>{t("orderCancellation.refreshFailed")}</AlertDescription></Alert>}
    {order.cancelled && <Alert><AlertDescription>{t("orderCancellation.saved")}</AlertDescription></Alert>}
  </div>;

  // Where a hidden frame cannot print, the ticket opens in a tab from this same tap.
  const printOrderTicket = () => {
    ticket.reset();
    if (!canPreviewPdfInline()) openTicket(order.id);
    else ticket.mutate(order.id);
  };

  const fulfillmentFeedback = <>
    {fulfillment?.error && <Alert variant="destructive"><AlertDescription>{fulfillment.error === "INSUFFICIENT_STOCK" && order.place?.warehouse
      ? t(fulfillment.operation === "deliver" ? "orderFulfillment.DELIVER_INSUFFICIENT_STOCK_IN" : "orderFulfillment.INSUFFICIENT_STOCK_IN", { warehouse: order.place.warehouse.name })
      : t(`orderFulfillment.${fulfillment.operation === "ship" && fulfillment.error === "PAYMENT_REQUIRED" ? "SHIP_PAYMENT_REQUIRED" : fulfillment.operation === "deliver" && fulfillment.error === "INSUFFICIENT_STOCK" ? "DELIVER_INSUFFICIENT_STOCK" : fulfillment.error}`, { defaultValue: t("orderFulfillment.saveError") })}</AlertDescription></Alert>}
    {fulfillment?.success && <Alert variant="success"><AlertDescription>{t(`orderFulfillment.${fulfillment.operation}Saved`)}</AlertDescription></Alert>}
  </>;

  return <OrderView state={state} onStateChange={edit} settings={settings} paymentMethods={paymentMethods}
    links={{ sales: base, deliverySettings: settingsPath, paymentSettings: paymentSettingsPath, createProduct: canCreateProducts ? base.replace(/\/orders$/, "/products") + "/new" : null, customers: base.replace(/\/orders$/, "/customers") }}
    catalogEpoch={catalogEpoch} catalogScope={{ orderId: order.id }} guard={guard} saving={saving} notice={doubt ? { kind: "doubt", checking: doubt === "checking" } : notice} attempts={attempts} headingFocus={headingFocus}
    unavailableVariantId={unavailableVariantId} coverRequired={false} format={{ amount: money, date }}
    userName={loaded.userName} discountLimit={loaded.discountLimit} onDismissNotice={() => setNotice(null)} onAcceptFreeDeliveryLoss={() => send(state, "accept")}
    newPaymentId={() => crypto.randomUUID()} onSave={save} onCheckAgain={() => setDoubt("checking")}
    saved={{ link, customer: loaded.customer, receiptUrls, manualPaymentId, paymentNames, voidResult, actionBusy: blocked && !saving && doubt === null, underHeader, onFulfill: operation => submit({ operation }, { method: "post" }), fulfillmentFeedback,
      onPrint: () => setPrintOpen(true), onDiscardChanges: discard, onReload: reload,
      inStore: loaded.inStore && { ...loaded.inStore, onPrintTicket: printOrderTicket },
      review: { review: loaded.review, onChanged: () => void revalidator.revalidate() }, taxSubmissionLock, saleDocument, onCancel: canCancel ? () => setCancelOpen(true) : undefined, canVoidPayments }} />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  const missing = isRouteErrorResponse(error) && error.status === 404;
  return <ErrorState title={missing ? t("orders.missing") : t("orders.loadError")} description={missing ? t("orders.missingHint") : t("common.retry")} action={<Button asChild variant="outline"><a href="../">{t("orders.view")}</a></Button>} />;
}

/** The cancel note of an order with a live sale document; the number stays on one line, as in the save dialog. */
function TaxSubmissionCancelNote({ note }: Readonly<{ note: ReturnType<typeof taxSubmissionCancelParts> }>) {
  return <p className="text-sm text-muted-foreground">{note.before}{note.number && <span className="whitespace-nowrap" data-testid="sale-document-number">{note.number}</span>}{note.after}</p>;
}
