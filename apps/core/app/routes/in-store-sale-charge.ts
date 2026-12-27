import type { ActionFunctionArgs } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import type { ChargeInStoreSaleError } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import { chargeErrorSchema } from "@core/src/features/in-store-sales/presentation/schemas";
import { chargeRequestSchema, saleResponseSchema } from "@shared/contracts/in-store-sales";
import { chargeStatuses, toChargeInput } from "@core/src/features/in-store-sales/presentation/sale-json";
import { reportPlaceRefused } from "@core/src/features/branches/presentation/place-refused";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };

function refusal(error: ChargeInStoreSaleError | Readonly<{ code: "INVALID_SALE" }>): Response {
  return Response.json(chargeErrorSchema.parse({ error }), { status: chargeStatuses[error.code], headers: noStore });
}

export async function action({ context, request }: ActionFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const input = chargeRequestSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return refusal({ code: "INVALID_SALE" });
  const { company, user, permissions, features } = context.get(privateUserContext);
  const charged = await inStoreSales.charge(toChargeInput(input.data), { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country, permissions, features });
  if (!charged.success) {
    if (charged.error.code === "BRANCH_NOT_ALLOWED")
      reportPlaceRefused({ companyId: company.id, userId: user.id, operation: "charge_in_store_sale", code: charged.error.code, readsBranches: true });
    return refusal(charged.error);
  }
  return Response.json(saleResponseSchema.parse({ sale: charged.data }), { status: 201, headers: noStore });
}
