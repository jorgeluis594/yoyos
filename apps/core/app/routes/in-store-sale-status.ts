import type { LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import type { CompanyId, UserId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { saleResponseSchema } from "@core/src/features/in-store-sales/presentation/schemas";
import type { OrderId } from "@core/src/features/orders/domain/order";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
const refusal = (code: string, status: number) => Response.json({ error: { code } }, { status, headers: noStore });

/** How the browser verifies a charge whose answer was lost: `404` is «not recorded». */
export async function loader({ context, params }: LoaderFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const orderId = z.uuid().safeParse(params.orderId);
  if (!orderId.success) return refusal("ORDER_NOT_FOUND", 404);
  const { company, user } = context.get(privateUserContext);
  const found = await inStoreSales.readSale(orderId.data as OrderId, { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country });
  if (!found.success) return refusal(found.error.code, found.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500);
  if (!found.data) return refusal("ORDER_NOT_FOUND", 404);
  return Response.json(saleResponseSchema.parse({ sale: found.data }), { headers: noStore });
}
