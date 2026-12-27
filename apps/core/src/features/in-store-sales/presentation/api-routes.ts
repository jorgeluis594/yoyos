import express, { type Request, type Response } from "express";
import { z } from "zod";
import { chargeRefusalSchema, chargeRequestSchema, saleOptionsResponseSchema, saleResponseSchema, voucherRequestSchema, voucherResponseSchema } from "@shared/contracts/in-store-sales";
import type { CompanyId, UserId } from "@shared/identity";
import { apiRefusal, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { sendParsed } from "@core/src/shared/presentation/in-store-api";
import { branches, saleBranch, saleStockScope } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { reportPlaceRefused } from "@core/src/features/branches/http-composition";
import { inStoreSalesFeature } from "@core/src/features/business-features/composition";
import { requireApiFeature } from "@core/src/features/business-features/http-composition";
import type { ChargeInStoreSaleError } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import type { VoucherIssueError } from "@core/src/features/in-store-sales/application/issue-in-store-voucher";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { catalogFilterOf, chargeStatuses, maxTextLength, readCatalog, readCodeMatch, readFailureStatus, readSaleStock, stockIdsOf, toChargeInput,
  voucherStatuses } from "@core/src/features/in-store-sales/presentation/sale-json";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { products } from "@core/src/features/products/composition";

/** The in-store sale for the app: the use cases the web runs, over the Bearer session. */
export const inStoreSaleRoutes = express.Router();
inStoreSaleRoutes.use(requireApiFeature(inStoreSalesFeature));

type Locals = Response<unknown, PrivateLocals>;

function accessOf(response: Locals) {
  const { company, user, permissions, features } = response.locals.auth;
  return { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country, companyName: company.name, permissions, features };
}

const invalid = (response: Locals) => apiRefusal(response, 400, { code: "INVALID_REQUEST" }, "Invalid request");
const readFailure = (response: Locals, error: Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>) =>
  apiRefusal(response, readFailureStatus(error.code), { code: error.code }, error.message);
const orderNotFound = (response: Locals) => apiRefusal(response, 404, { code: "ORDER_NOT_FOUND" }, "Order not found");

function chargeRefused(response: Locals, error: ChargeInStoreSaleError | Readonly<{ code: "INVALID_SALE"; message: string }>) {
  return apiRefusal(response, chargeStatuses[error.code], chargeRefusalSchema.parse(error), error.message);
}
const voucherRefused = (response: Locals, error: VoucherIssueError) => apiRefusal(response, voucherStatuses[error.code], { code: error.code }, error.message);

const branchQuery = z.uuid().nullable();
/** The branch of the query checked against where the person sells, as the web does; answers the refusal itself and returns `null`. */
async function placeOf(request: Request, response: Locals) {
  const named = branchQuery.safeParse(request.query.branchId ?? null);
  if (!named.success) { invalid(response); return null; }
  const workplaces = await branches.loadWorkplaces(accessOf(response));
  if (!workplaces.success) { readFailure(response, workplaces.error); return null; }
  const branchId = named.data as BranchId | null;
  const scope = saleStockScope(branchId, workplaces.data);
  if (!scope.success) {
    const { companyId, userId } = accessOf(response);
    reportPlaceRefused({ companyId, userId, operation: "read_in_store_sale", code: scope.error.code, readsBranches: true });
    apiRefusal(response, 409, { code: scope.error.code }, scope.error.message);
    return null;
  }
  // Only a business with branches has people assigned to them.
  const chosen = workplaces.data.enabled ? saleBranch(branchId, workplaces.data) : null;
  return { scope: scope.data, branchId: chosen?.success ? chosen.data.id : null };
}

inStoreSaleRoutes.get("/options", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const place = await placeOf(request, response);
  if (!place) return;
  const [people, voucherOptions] = await Promise.all([inStoreSales.people(place.branchId), inStoreSales.voucherOptions(accessOf(response))]);
  if (!people.success) return apiRefusal(response, 503, { code: "PERSISTENCE_UNAVAILABLE" }, "Unable to read the people");
  return sendParsed(response, "in_store_options", () => saleOptionsResponseSchema.parse({ people: people.data, voucherOptions: voucherOptions.success ? voucherOptions.data : null }));
});

inStoreSaleRoutes.get("/catalog", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const filter = catalogFilterOf({ text: request.query.text ?? "", category: request.query.category ?? null, after: request.query.after ?? null });
  if (!filter) return invalid(response);
  const place = await placeOf(request, response);
  if (!place) return;
  const catalog = await readCatalog(place.scope, filter);
  return catalog.success ? sendParsed(response, "in_store_catalog", () => catalog.data) : readFailure(response, catalog.error);
});

inStoreSaleRoutes.get("/codes", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const code = z.string().max(maxTextLength).refine((text) => text.trim() !== "").safeParse(request.query.code);
  if (!code.success) return invalid(response);
  const place = await placeOf(request, response);
  if (!place) return;
  const found = await readCodeMatch(products.findVariantByScannedCode, place.scope, code.data);
  return found.success ? sendParsed(response, "in_store_codes", () => found.data) : readFailure(response, found.error);
});

inStoreSaleRoutes.get("/stock", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const ids = typeof request.query.ids === "string" ? stockIdsOf(request.query.ids) : null;
  if (!ids) return invalid(response);
  const place = await placeOf(request, response);
  if (!place) return;
  const stock = await readSaleStock(place.scope, ids);
  return stock.success ? sendParsed(response, "in_store_stock", () => stock.data) : readFailure(response, stock.error);
});

inStoreSaleRoutes.post("/", requireApiPermission("orders.sell"), async (request, response: Locals) => {
  const input = chargeRequestSchema.safeParse(request.body);
  if (!input.success) return chargeRefused(response, { code: "INVALID_SALE", message: "Invalid sale" });
  const access = accessOf(response);
  const charged = await inStoreSales.charge(toChargeInput(input.data), access, "app");
  if (!charged.success) {
    if (charged.error.code === "BRANCH_NOT_ALLOWED")
      reportPlaceRefused({ companyId: access.companyId, userId: access.userId, operation: "charge_in_store_sale", code: charged.error.code, readsBranches: true });
    return chargeRefused(response, charged.error);
  }
  return sendParsed(response, "in_store_charge", () => saleResponseSchema.parse({ sale: charged.data }), 201);
});

/** How the app verifies a charge whose answer was lost: `ORDER_NOT_FOUND` is «not recorded». */
inStoreSaleRoutes.get("/:orderId", requireApiPermission("orders.sell"), async (request: Request<{ orderId: string }>, response: Locals) => {
  const orderId = z.uuid().safeParse(request.params.orderId);
  if (!orderId.success) return orderNotFound(response);
  const found = await inStoreSales.readSale(orderId.data as OrderId, accessOf(response));
  if (!found.success) return found.error.code === "PERSISTENCE_UNAVAILABLE" ? readFailure(response, { code: found.error.code, message: found.error.message })
    : readFailure(response, { code: "INVALID_STORED_DATA", message: found.error.message });
  return found.data ? sendParsed(response, "in_store_sale", () => saleResponseSchema.parse({ sale: found.data })) : orderNotFound(response);
});

inStoreSaleRoutes.post("/:orderId/voucher", requireApiPermission("sale_documents.issue"), async (request: Request<{ orderId: string }>, response: Locals) => {
  const orderId = z.uuid().safeParse(request.params.orderId);
  if (!orderId.success) return orderNotFound(response);
  const input = voucherRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const { documentId, voucher, customerName } = input.data;
  const issued = await inStoreSales.issueVoucher({ orderId: orderId.data as OrderId, documentId: documentId as SaleDocumentId, voucher, customerName }, accessOf(response));
  return issued.success ? sendParsed(response, "in_store_voucher", () => voucherResponseSchema.parse({ documentId })) : voucherRefused(response, issued.error);
});
