import type { LoaderFunctionArgs } from "react-router";
import { products } from "@core/src/features/products/composition";
import { z } from "zod";
import type { CompanyId, UserId } from "@shared/identity";
import { branches, saleStockScope } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { findSellableVariantStock } from "@core/src/features/products";
import type { VariantId } from "@core/src/features/products/domain/product";
import { privateUserContext } from "@core/app/private-user-context";
import { codeResponseSchema, searchResponseSchema, stockResponseSchema, type SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
/** Initial limit, adjustable: the longest code or text worth looking up. */
const maxTextLength = 100;
const maxStockIds = 200;

type SaleVariant = Extract<Awaited<ReturnType<typeof products.searchSaleVariants>>, { success: true }>["data"]["variants"][number];
const toJson = ({ variantId, productName, variantAttributes, sku, unitPrice, available, volumePrices }: SaleVariant): SaleVariantJson =>
  ({ variantId, productName, variantAttributes: { ...variantAttributes }, sku, unitPrice, available, volumePrices: [...volumePrices] });
const refusal = (code: "INVALID_REQUEST" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "BRANCH_NOT_ALLOWED", status: number) => Response.json({ error: { code } }, { status, headers: noStore });
const failure = (code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA") => refusal(code, code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500);

export async function loader({ context, request }: LoaderFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const query = new URL(request.url).searchParams;
  const code = query.get("code");
  const text = query.get("text");
  const branch = z.uuid().nullable().safeParse(query.get("branch"));
  const ids = query.get("ids");
  if (!branch.success) return refusal("INVALID_REQUEST", 400);
  const { company, user, permissions, features } = context.get(privateUserContext);
  const workplaces = await branches.loadWorkplaces({ companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features });
  if (!workplaces.success) return failure(workplaces.error.code);
  // The units are those of the warehouse of the branch of the sale.
  const scope = saleStockScope(branch.data as BranchId | null, workplaces.data);
  if (!scope.success) return refusal("BRANCH_NOT_ALLOWED", 409);
  if (ids !== null) {
    // Read again for the lines of the sale when its branch changes.
    const asked = z.array(z.uuid()).min(1).max(maxStockIds).safeParse(ids.split(","));
    if (!asked.success) return refusal("INVALID_REQUEST", 400);
    const stock = await findSellableVariantStock(scope.data, asked.data as VariantId[]);
    if (!stock.success) return failure(stock.error.code === "PERSISTENCE_UNAVAILABLE" ? stock.error.code : "INVALID_STORED_DATA");
    return Response.json(stockResponseSchema.parse({ lines: asked.data.map((variantId) => ({ variantId, available: stock.data.get(variantId as VariantId) ?? 0 })) }), { headers: noStore });
  }
  if (code !== null && code.trim() !== "" && code.length <= maxTextLength) {
    const found = await products.findVariantByCode(scope.data, code);
    if (!found.success) return failure(found.error.code);
    const match = found.data?.status === "sellable" ? { status: found.data.status, variant: toJson(found.data.variant) } : found.data;
    return Response.json(codeResponseSchema.parse({ match }), { headers: noStore });
  }
  if (text === null || text.length > maxTextLength) return refusal("INVALID_REQUEST", 400);
  const found = await products.searchSaleVariants(scope.data, text);
  if (!found.success) return failure(found.error.code);
  return Response.json(searchResponseSchema.parse({ variants: found.data.variants.map(toJson), hasMore: found.data.hasMore }), { headers: noStore });
}
