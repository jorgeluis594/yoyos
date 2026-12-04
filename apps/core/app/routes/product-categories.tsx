import { useTranslation } from "react-i18next";
import { data, isRouteErrorResponse, useLoaderData, type ActionFunctionArgs, type ClientActionFunctionArgs } from "react-router";
import { log } from "@core/src/shared/infrastructure/logger";
import { ErrorState } from "@core/app/components/ui/error-state";
import { Button } from "@core/app/components/ui/button";
import { productCategories } from "@core/src/features/products/product-categories";
import { categoryActionSchema, type CategoryActionResult } from "@core/src/features/products/presentation/category-schemas";
import { CategoriesScreen } from "@core/src/features/products/presentation/categories-screen";

/** Serves the screen and the product form's category search (through a fetcher). `productCount` counts every product of the category. */
export async function loader() {
  try {
    const result = await productCategories.list();
    if (!result.success) throw new Response("Unable to load categories", { status: 503 });
    return { categories: result.data };
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    log.error({ event: "unable_to_list_product_categories", err: cause }, "unable_to_list_product_categories");
    throw new Response("Unable to load categories", { status: 503 });
  }
}

const reply = (body: CategoryActionResult, status = 200) => data(body, { status });

export async function action({ request }: ActionFunctionArgs) {
  let raw: unknown;
  try { raw = await request.json(); } catch { return reply({ ok: false, code: "INVALID_INPUT" }, 400); }
  const body = categoryActionSchema.safeParse(raw);
  if (!body.success) return reply({ ok: false, code: "INVALID_INPUT" }, 400);
  try {
    switch (body.data.intent) {
      case "create": {
        const result = await productCategories.create({ name: body.data.name });
        if (result.success) return reply({ ok: true, intent: "create", kind: result.data.kind, category: result.data.category });
        const error = result.error;
        if (error.code === "INVALID_CATEGORY_NAME") return reply({ ok: false, code: error.code, reason: error.reason, ...(error.maxLength ? { maxLength: error.maxLength } : {}) }, 400);
        if (error.code === "CATEGORY_LIMIT_REACHED") return reply({ ok: false, code: error.code, maximum: error.maximum }, 409);
        return reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
      }
      case "rename": {
        const result = await productCategories.rename({ categoryId: body.data.categoryId, name: body.data.name });
        if (result.success) return reply({ ok: true, intent: "rename", category: result.data });
        const error = result.error;
        if (error.code === "INVALID_CATEGORY_NAME") return reply({ ok: false, code: error.code, reason: error.reason, ...(error.maxLength ? { maxLength: error.maxLength } : {}) }, 400);
        if (error.code === "CATEGORY_NAME_TAKEN") return reply({ ok: false, code: error.code, ...(error.name ? { name: error.name } : {}) }, 409);
        if (error.code === "CATEGORY_NOT_FOUND") return reply({ ok: false, code: error.code }, 404);
        return reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
      }
      case "delete": {
        const result = await productCategories.delete({ categoryId: body.data.categoryId });
        return result.success ? reply({ ok: true, intent: "delete" }) : reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
      }
    }
  } catch (cause) {
    log.error({ event: "product_category_request_failed", entryPoint: "web_action", intent: body.data.intent, errorCode: "INTERNAL_ERROR", err: cause }, "product_category_request_failed");
    return reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
  }
}

/** Offline before sending is «not sent»; a lost response is «in doubt»: the change may have been applied. Client errors keep their usual handling. */
export async function clientAction({ serverAction }: ClientActionFunctionArgs): Promise<CategoryActionResult | Awaited<ReturnType<typeof action>>> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { ok: false, code: "NOT_SENT" };
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if ((cause instanceof Response && cause.status < 500) || isRouteErrorResponse(cause)) throw cause;
    return { ok: false, code: "IN_DOUBT" };
  }
}

export default function ProductCategories() {
  const { categories } = useLoaderData<typeof loader>();
  return <CategoriesScreen categories={categories} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  return <ErrorState title={t("productCategories.loadError")}
    action={<Button asChild variant="outline"><a href="">{t("productCategories.retry")}</a></Button>} />;
}
