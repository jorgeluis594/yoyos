import type { LoaderFunctionArgs } from "react-router";
import { products } from "@core/src/features/products/composition";
import { z } from "zod";
import type { CompanyId, UserId } from "@shared/identity";
import { branches, saleStockScope } from "@core/src/features/branches/composition";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { findSellableVariantStock } from "@core/src/features/products";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { privateUserContext } from "@core/app/private-user-context";
import { codeResponseSchema, catalogResponseSchema, stockResponseSchema, type SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";
import { resourceRefusal } from "@core/app/page-access";
import { inStoreSalesFeature } from "@core/src/features/business-features/domain/feature";

export { middleware } from "@core/app/private-access";

const noStore = { "Cache-Control": "no-store" };
/** Initial limit, adjustable: the longest code or text worth looking up. */
const maxTextLength = 100;
const maxStockIds = 200;
const catalogFilterSchema = z.object({ text: z.string().max(maxTextLength), category: z.uuid().nullable(), after: z.uuid().nullable() });

type SaleVariant = Extract<Awaited<ReturnType<typeof products.readSaleCatalog>>, { success: true }>["data"]["products"][number]["variants"][number];
type Photo = Readonly<{ imageId: string | null }>;
/** The photo addresses in one lookup; a photo that cannot be read is left out and the screen shows the initial. */
async function photosOf(items: readonly Photo[]) {
  const urls = await products.resolveListImages([...new Set(items.flatMap(({ imageId }) => imageId ? [imageId as ImageId] : []))]);
  return ({ imageId }: Photo) => imageId ? urls.get(imageId as ImageId) ?? null : null;
}
const toJson = (variant: SaleVariant, imageUrl: string | null): SaleVariantJson => {
  const { variantId, productId, productName, variantAttributes, sku, unitPrice, available, volumePrices } = variant;
  return { variantId, productId, productName, variantAttributes: { ...variantAttributes }, sku, unitPrice, available, volumePrices: [...volumePrices], imageUrl };
};
const refusal = (code: "INVALID_REQUEST" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA" | "BRANCH_NOT_ALLOWED", status: number) => Response.json({ error: { code } }, { status, headers: noStore });
const failure = (code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA") => refusal(code, code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500);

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
    const asked = z.array(z.uuid()).min(1).max(maxStockIds).safeParse(ids.split(","));
    if (!asked.success) return refusal("INVALID_REQUEST", 400);
    const stock = await findSellableVariantStock(scope.data, asked.data as VariantId[]);
    if (!stock.success) return failure(stock.error.code === "PERSISTENCE_UNAVAILABLE" ? stock.error.code : "INVALID_STORED_DATA");
    return Response.json(stockResponseSchema.parse({ lines: asked.data.map((variantId) => ({ variantId, available: stock.data.get(variantId as VariantId) ?? 0 })) }), { headers: noStore });
  }
  if (code !== null && code.trim() !== "" && code.length <= maxTextLength) {
    const found = await products.findVariantByCode(scope.data, code);
    if (!found.success) return failure(found.error.code);
    const match = found.data?.status === "sellable"
      ? { status: found.data.status, variant: toJson(found.data.variant, (await photosOf([found.data.variant]))(found.data.variant)) } : found.data;
    return Response.json(codeResponseSchema.parse({ match }), { headers: noStore });
  }
  const filter = catalogFilterSchema.safeParse({ text: query.get("text"), category: query.get("category"), after: query.get("after") });
  if (!filter.success) return refusal("INVALID_REQUEST", 400);
  const { text, category, after } = filter.data;
  const page = await products.readSaleCatalog(scope.data, { text, categoryId: category as CategoryId | null, after: after as ProductId | null });
  if (!page.success) return failure(page.error.code);
  const categories = after ? null : await products.listSaleCategories();
  if (categories && !categories.success) return failure(categories.error.code);
  const photoOf = await photosOf(page.data.products.flatMap((product) => [product, ...product.variants]));
  return Response.json(catalogResponseSchema.parse({ next: page.data.next, categories: categories?.data ?? null,
    products: page.data.products.map(({ productId, name, imageId, options, variants }) =>
      ({ productId, name, imageUrl: photoOf({ imageId }), options, variants: variants.map((variant) => toJson(variant, photoOf(variant))) })) }), { headers: noStore });
}
