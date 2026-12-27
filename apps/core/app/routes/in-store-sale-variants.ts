import type { LoaderFunctionArgs } from "react-router";
import { products } from "@core/src/features/products/composition";
import { z } from "zod";
import type { CompanyId, UserId } from "@shared/identity";
import { branches, saleStockScope } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { privateUserContext } from "@core/app/private-user-context";
import { catalogFilterOf, maxTextLength, readCatalog, readCodeMatch, readFailureStatus, readSaleStock, stockIdsOf } from "@core/src/features/in-store-sales/presentation/sale-json";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
const refusal = (code: "INVALID_REQUEST" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "BRANCH_NOT_ALLOWED", status: number) => Response.json({ error: { code } }, { status, headers: noStore });
const failure = (code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA") => refusal(code, readFailureStatus(code));
const answer = (body: unknown) => Response.json(body, { headers: noStore });

export async function loader({ context, request }: LoaderFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const query = new URL(request.url).searchParams;
  const code = query.get("code");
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
    const asked = stockIdsOf(ids);
    if (!asked) return refusal("INVALID_REQUEST", 400);
    const stock = await readSaleStock(scope.data, asked);
    return stock.success ? answer(stock.data) : failure(stock.error.code);
  }
  if (code !== null && code.trim() !== "" && code.length <= maxTextLength) {
    const found = await readCodeMatch(products.findVariantByCode, scope.data, code);
    return found.success ? answer(found.data) : failure(found.error.code);
  }
  const filter = catalogFilterOf({ text: query.get("text"), category: query.get("category"), after: query.get("after") });
  if (!filter) return refusal("INVALID_REQUEST", 400);
  const catalog = await readCatalog(scope.data, filter);
  return catalog.success ? answer(catalog.data) : failure(catalog.error.code);
}
