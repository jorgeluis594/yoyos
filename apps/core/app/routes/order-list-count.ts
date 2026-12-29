import type { LoaderFunctionArgs } from "react-router";
import { salesCalendarDay } from "@shared/orders-date";
import { privateUserContext } from "@core/app/private-user-context";
import { orders } from "@core/src/features/orders/composition";
import { orderListCriteria, parseOrderListQuery } from "@core/src/features/orders/presentation/order-list-filters";
import { requirePagePermission } from "@core/app/page-access";

const noStore = { "Cache-Control": "no-store" };

/** How many sales the list would show for these filters: the filters drawer's «Ver N ventas». */
export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "orders.view");
  const parsed = parseOrderListQuery(new URL(request.url).searchParams);
  if (!parsed.success) return Response.json({ code: "INVALID_FILTERS" }, { status: 400, headers: noStore });
  const { company, user } = context.get(privateUserContext);
  const result = await orders.countAggregates({ ...orderListCriteria(parsed.data, salesCalendarDay(new Date())), page: 1 }, { companyId: company.id, userId: user.id });
  if (!result.success) return Response.json({ code: result.error.code }, { status: result.error.code === "INVALID_ORDER" ? 400 : 503, headers: noStore });
  return Response.json({ total: result.data }, { headers: noStore });
}
