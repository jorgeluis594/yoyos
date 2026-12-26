import type { UserId } from "@shared/identity";
import { companyPath, languageForLocale } from "@core/app/locale";
import { log } from "@core/src/shared/infrastructure/logger";
import { data, redirect, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@/private-user-context";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { productEditing } from "@core/src/features/products/product-editing";
import { requireStockPlaces } from "@core/app/stock-places";
import { variantStockWhere } from "@core/src/composition/stock-places";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";
import { productVariantActions } from "@core/src/features/products/product-variant-actions";
import { toProductDetailResponse } from "@core/src/features/products/presentation/product-presenter";
import { saveErrors } from "@core/src/features/products/presentation/messages";
import { inDoubtOutcome, offlineOutcome, outcomeFor, parseVariantAction, type VariantIntent, type VariantOutcome } from "@core/src/features/products/presentation/variant-detail-model";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The variant has no page of its own any more: the web edits it in the «Precio y stock» card of the product form, and this route is where the card sends its status and delete actions. */
export function loader({ context, params, request }: LoaderFunctionArgs) {
  requirePagePermission(context, "products.view");
  if (!params.productId || !uuid.test(params.productId)) throw new Response("Not found", { status: 404 });
  const company = context.get(privateUserContext).company;
  // A product of another company or a missing one answers its 404 through the product page itself.
  const url = new URL(request.url);
  // The query stays: it carries why a refused action came back here.
  return redirect(companyPath(url.pathname, company.country, `/products/${params.productId}`) + url.search);
}

/** The intent a rejected body names, so its error lands where that action shows errors. */
function namedIntent(body: string): VariantIntent {
  try {
    const { intent } = JSON.parse(body) as { intent?: unknown };
    return intent === "status" || intent === "delete" ? intent : "update";
  } catch { return "update"; }
}

/** The product as it is now, for the rejections whose text names a stock or a price; `null` when it cannot be read. */
async function currentProduct(productId: ProductId, canSeeCost: boolean, scope: StockScope) {
  try {
    const result = await productEditing.get(productId, scope);
    return result.success && result.data ? toProductDetailResponse(result.data, canSeeCost).product : null;
  } catch { return null; }
}

export async function action({ request, params, context }: ActionFunctionArgs): Promise<Response | VariantOutcome> {
  requireActionPermission(context, request, "products.manage");
  const language = languageForLocale(new URL(request.url).pathname.split("/")[1]);
  if (!params.productId || !uuid.test(params.productId) || !params.variantId || !uuid.test(params.variantId)) throw new Response("Not found", { status: 404 });
  const body = await request.text();
  const parsed = parseVariantAction(body);
  if (!parsed.success) return { intent: namedIntent(body), failed: true, errors: saveErrors(parsed.error, language) };
  const ids = { productId: params.productId as ProductId, variantId: params.variantId as VariantId };
  const { intent } = parsed.data;
  const { user, permissions } = context.get(privateUserContext);
  const userId = user.id as UserId;
  const canSeeCost = permissions.includes("products.view_cost");
  try {
    const request = parsed.data;
    const places = await requireStockPlaces(context);
    // These actions type no count: what they answer adds up every warehouse of the person.
    const scope = places.warehouses.map(({ id }) => id as WarehouseId);
    const result = request.intent === "update"
      ? await productVariantActions.update({ ...ids, ...request.request, warehouseId: null }, userId, scope)
      : request.intent === "status" ? await productVariantActions.changeStatus({ ...ids, status: request.request.status }, userId, scope)
      : await productVariantActions.delete(ids, userId, scope);
    // A deleted variant answers no detail: the page reloads the product itself.
    if (result.success && intent === "delete") return { intent: "delete", deleted: true };
    const needsProduct = !result.success && (result.error.code === "VARIANT_HAS_STOCK"
      || (result.error.code === "VALIDATION_ERROR" && "issues" in result.error && (result.error.issues as readonly { reason: string }[]).some((issue) => issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE")));
    const outcome = outcomeFor(intent, result, {
      product: needsProduct ? await currentProduct(ids.productId, canSeeCost, scope) : null, variantId: ids.variantId,
      where: !result.success && result.error.code === "VARIANT_HAS_STOCK" ? await variantStockWhere([ids.variantId], places) : undefined,
      ...(parsed.data.intent === "status" ? { status: parsed.data.request.status } : {}),
    }, language);
    return result.success && "saved" in outcome ? { ...outcome, product: toProductDetailResponse(result.data, canSeeCost).product } : outcome;
  } catch (cause) {
    log.error({ event: "unable_to_change_product_variant", intent, err: cause }, "unable_to_change_product_variant");
    return inDoubtOutcome(intent, language);
  }
}

// A request that never reached the server is a connection problem; a gateway failure after it left is an uncertain result. Redirects and client errors keep their usual handling.
export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  const sent = await request.clone().json().catch(() => ({})) as { intent?: VariantIntent; status?: "active" | "inactive" };
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    const language = languageForLocale(new URL(request.url).pathname.split("/")[1]);
    const intent = sent.intent ?? "update";
    return data(lost === "offline" ? offlineOutcome(intent, sent.status, language) : inDoubtOutcome(intent, language), { status: lostResponseStatus });
  }
}

// The loader always redirects, so this never renders. Having a default export keeps the route in the client's route tree, which is what makes `clientAction` run for the modal's fetcher (without it the modal would post to a plain resource route and a lost connection would reach the error boundary).
export default function ProductVariant() {
  return null;
}
