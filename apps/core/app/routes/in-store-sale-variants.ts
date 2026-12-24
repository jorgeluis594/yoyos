import type { LoaderFunctionArgs } from "react-router";
import { products } from "@core/src/features/products/composition";
import { withMainStock } from "@core/src/features/branches/composition";
import { codeResponseSchema, searchResponseSchema, type SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
/** Initial limit, adjustable: the longest code or text worth looking up. */
const maxTextLength = 100;

type SaleVariant = Extract<Awaited<ReturnType<typeof products.searchSaleVariants>>, { success: true }>["data"]["variants"][number];
const toJson = ({ variantId, productName, variantAttributes, sku, unitPrice, available, volumePrices }: SaleVariant): SaleVariantJson =>
  ({ variantId, productName, variantAttributes: { ...variantAttributes }, sku, unitPrice, available, volumePrices: [...volumePrices] });
const refusal = (code: "INVALID_REQUEST" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA", status: number) => Response.json({ error: { code } }, { status, headers: noStore });
const failure = (code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA") => refusal(code, code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500);

export async function loader({ context, request }: LoaderFunctionArgs) {
  const forbidden = resourceRefusal(context, "orders.sell", inStoreSalesFeature);
  if (forbidden) return forbidden;
  const query = new URL(request.url).searchParams;
  const code = query.get("code");
  const text = query.get("text");
  if (code !== null && code.trim() !== "" && code.length <= maxTextLength) {
    const found = await withMainStock(({ scope }) => products.findVariantByCode(scope, code));
    if (!found.success) return failure(found.error.code);
    const match = found.data?.status === "sellable" ? { status: found.data.status, variant: toJson(found.data.variant) } : found.data;
    return Response.json(codeResponseSchema.parse({ match }), { headers: noStore });
  }
  if (text === null || text.length > maxTextLength) return refusal("INVALID_REQUEST", 400);
  const found = await withMainStock(({ scope }) => products.searchSaleVariants(scope, text));
  if (!found.success) return failure(found.error.code);
  return Response.json(searchResponseSchema.parse({ variants: found.data.variants.map(toJson), hasMore: found.data.hasMore }), { headers: noStore });
}
