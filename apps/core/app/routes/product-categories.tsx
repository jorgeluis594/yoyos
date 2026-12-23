import { useTranslation } from "react-i18next";
import { data, useLoaderData, type ActionFunctionArgs, type ClientActionFunctionArgs, type ClientLoaderFunctionArgs, type LoaderFunctionArgs, useRouteError } from "react-router";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { log } from "@core/src/shared/infrastructure/logger";
import { privateUserContext } from "@core/app/private-user-context";
import type { UserId } from "@shared/identity";
import { ErrorState } from "@core/app/components/ui/error-state";
import { Button } from "@core/app/components/ui/button";
import { productCategories } from "@core/src/features/products/product-categories";
import { categoryActionSchema, type CategoryActionResult } from "@core/src/features/products/presentation/category-schemas";
import { CategoriesScreen } from "@core/src/features/products/presentation/categories-screen";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

/**
 * Serves the screen and the product form's category search (through a fetcher). `productCount` counts every product of the category.
 * The form asks with `?form=1`: a fetcher error would reach the page's error boundary and lose the open form, so a failed read answers `failed` instead.
 */
export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "products.manage");
  const forForm = new URL(request.url).searchParams.get("form") === "1";
  try {
    const result = await productCategories.list();
    if (!result.success) throw new Response("Unable to load categories", { status: 503 });
    return { categories: result.data, failed: false };
  } catch (cause) {
    if (!(cause instanceof Response)) log.error({ event: "unable_to_list_product_categories", err: cause }, "unable_to_list_product_categories");
    if (forForm) return { categories: [], failed: true };
    throw cause instanceof Response ? cause : new Response("Unable to load categories", { status: 503 });
  }
}

const reply = (body: CategoryActionResult, status = 200) => data(body, { status });

export async function action({ request, context }: ActionFunctionArgs) {
  requireActionPermission(context, request, "products.manage");
  const userId = context.get(privateUserContext).user.id as UserId;
  let raw: unknown;
  try { raw = await request.json(); } catch { return reply({ ok: false, code: "INVALID_INPUT" }, 400); }
  const body = categoryActionSchema.safeParse(raw);
  if (!body.success) return reply({ ok: false, code: "INVALID_INPUT" }, 400);
  try {
    switch (body.data.intent) {
      case "create": {
        const result = await productCategories.create({ name: body.data.name }, userId);
        if (result.success) return reply({ ok: true, intent: "create", kind: result.data.kind, category: result.data.category });
        const error = result.error;
        if (error.code === "INVALID_CATEGORY_NAME") return reply({ ok: false, code: error.code, reason: error.reason, ...(error.maxLength ? { maxLength: error.maxLength } : {}) }, 400);
        if (error.code === "CATEGORY_LIMIT_REACHED") return reply({ ok: false, code: error.code, maximum: error.maximum }, 409);
        return reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
      }
      case "rename": {
        const result = await productCategories.rename({ categoryId: body.data.categoryId, name: body.data.name }, userId);
        if (result.success) return reply({ ok: true, intent: "rename", category: result.data });
        const error = result.error;
        if (error.code === "INVALID_CATEGORY_NAME") return reply({ ok: false, code: error.code, reason: error.reason, ...(error.maxLength ? { maxLength: error.maxLength } : {}) }, 400);
        if (error.code === "CATEGORY_NAME_TAKEN") return reply({ ok: false, code: error.code, ...(error.name ? { name: error.name } : {}) }, 409);
        if (error.code === "CATEGORY_NOT_FOUND") return reply({ ok: false, code: error.code }, 404);
        return reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
      }
      case "delete": {
        const result = await productCategories.delete({ categoryId: body.data.categoryId }, userId);
        return result.success ? reply({ ok: true, intent: "delete" }) : reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
      }
    }
  } catch (cause) {
    log.error({ event: "product_category_request_failed", entryPoint: "web_action", intent: body.data.intent, errorCode: "INTERNAL_ERROR", err: cause }, "product_category_request_failed");
    return reply({ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503);
  }
}

/**
 * The form's category search asks for `?form=1` through a fetcher, and a fetcher error replaces the whole product page with its error state, wiping the open form.
 * A request that never reached the server (offline) or a gateway failure becomes the same `failed` answer as the server loader's. Redirects (an expired session),
 * client errors and every call without `form=1` keep their usual handling. No `hydrate`: the Categorías screen's server render is unchanged.
 */
export async function clientLoader({ request, serverLoader }: ClientLoaderFunctionArgs) {
  try { return await serverLoader<typeof loader>(); }
  catch (cause) {
    if (new URL(request.url).searchParams.get("form") !== "1" || !lostResponse(cause)) throw cause;
    return { categories: [], failed: true };
  }
}

// A request that never reached the server is «not sent»; a gateway failure after it left is «in doubt». Redirects and client errors keep their usual handling.
// The lost answers carry `lostResponseStatus` so the offline one does not revalidate the loader (it would fail and replace the dialog with the load error).
export async function clientAction({ serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    return reply({ ok: false, code: lost === "offline" ? "NOT_SENT" : "IN_DOUBT" }, lostResponseStatus);
  }
}

const reloadsList: readonly string[] = ["CATEGORY_NOT_FOUND", "PERSISTENCE_UNAVAILABLE", "IN_DOUBT"];

/** The list reloads after a success, a missing category and an answer in doubt (the screen asks the seller to check it); a rejection or an unsent request leaves it as it is. */
export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult?: unknown; defaultShouldRevalidate: boolean }) {
  const code = actionResult && typeof actionResult === "object" && "code" in actionResult ? (actionResult as { code: unknown }).code : undefined;
  if (typeof code === "string" && reloadsList.includes(code)) return true;
  if (code === "NOT_SENT") return false;
  return defaultShouldRevalidate;
}

export default function ProductCategories() {
  const { categories } = useLoaderData<typeof loader>();
  return <CategoriesScreen categories={categories} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("productCategories.loadError")}
    action={<Button asChild variant="outline"><a href="">{t("productCategories.retry")}</a></Button>} />;
}
