import type { LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { countryCurrencies, type Country } from "@shared/country";
import type { CompanyId, UserId } from "@shared/identity";
import { formatCurrency } from "@core/app/format-currency";
import { languageForLocale } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSales } from "@core/src/features/in-store-sales/composition";
import { inStoreSaleTextsEs, inStoreSaleTextsPt } from "@core/src/features/in-store-sales/presentation/in-store-sale-texts";
import type { OrderId } from "@core/src/features/orders/domain/order";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
const refusal = (code: string, status: number) => Response.json({ error: { code } }, { status, headers: noStore });
const statuses = { ORDER_NOT_FOUND: 404, INVOICING_UNAVAILABLE: 422, TICKET_FAILED: 500, PERSISTENCE_UNAVAILABLE: 503, INVALID_STORED_DATA: 500 } as const;

/** The 80 mm ticket of an in-store sale, shown by the browser and never stored. */
export async function loader({ context, params, request }: LoaderFunctionArgs) {
  // Reading an order's ticket is reading the order: it stays with the feature switched off.
  const forbidden = resourceRefusal(context, "orders.view");
  if (forbidden) return forbidden;
  const orderId = z.uuid().safeParse(params.orderId);
  if (!orderId.success) return refusal("ORDER_NOT_FOUND", 404);
  const { company, user, features } = context.get(privateUserContext);
  const language = languageForLocale(new URL(request.url).pathname.split("/")[1] ?? "");
  const currency = countryCurrencies[company.country as Country];
  const drawn = await inStoreSales.ticket(orderId.data as OrderId,
    { companyId: company.id as CompanyId, userId: user.id as UserId, country: company.country, companyName: company.name, features },
    { texts: (language === "pt" ? inStoreSaleTextsPt : inStoreSaleTextsEs).ticket, money: (amount) => formatCurrency(amount, currency, language) });
  if (!drawn.success) return refusal(drawn.error.code, statuses[drawn.error.code]);
  return new Response(new Uint8Array(drawn.data.bytes), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${drawn.data.fileName}"`, ...noStore } });
}
