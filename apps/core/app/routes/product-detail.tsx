import { useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { companyPath, languageForLocale, localizedPath } from "@core/app/locale";
import resources from "@core/app/locales";
import { log } from "@core/src/shared/infrastructure/logger";
import { data, isRouteErrorResponse, Link, PrefetchPageLinks, UNSAFE_FrameworkContext, useActionData, useFetcher, useLoaderData, useLocation, useNavigation, useRevalidator, useSubmit, redirect, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ErrorState } from "@/components/ui/error-state";
import { SuccessToast } from "@core/app/components/ui/toast";
import { PageContainer } from "@/components/ui/page-container";
import { PageHeader } from "@/components/ui/page-header";
import { privateUserContext } from "@/private-user-context";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { saveProductRequestSchema } from "@shared/contracts/products";
import { buildSaveProductBody, draftFromProduct } from "@shared/product-variants";
import { visibilityToSave } from "@shared/product-visibility";
import { catalogStorefront } from "@core/src/features/catalog";
import type { CompanyId, UserId } from "@shared/identity";
import { resolveCatalogEmptied } from "@core/src/features/products/presentation/catalog-emptied";
import { productEditing } from "@core/src/features/products/product-editing";
import { toProductDetailResponse } from "@core/src/features/products/presentation/product-presenter";
import { parseRequestJson, toSaveInput } from "@core/src/features/products/presentation/request-input";
import { saveFeedback, type SaveFeedback } from "@core/src/features/products/presentation/messages";
import { ProductForm, type ProductFormSubmission, type ProductFormValues } from "@core/src/features/products/presentation/product-form";
import { variantFetcherKey } from "@core/src/features/products/presentation/variant-actions";
import type { VariantOutcome } from "@core/src/features/products/presentation/variant-detail-model";
import type { ProductId } from "@core/src/features/products/domain/product";
import { logPageRefusal, offeredWarehouses, requireStockPlaces, requireStockScope } from "@core/app/stock-places";
import { refusedForStock, saveNeedsWarehouse, variantStockWhere, writtenWarehouse } from "@core/src/composition/stock-places";
import { adjustableWarehouse, type Workplaces } from "@core/src/features/branches/domain/workplaces";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import { refusedWarehouse } from "@core/app/page-access";
import { NoWarehouseNotice } from "@core/src/features/products/presentation/no-warehouse-notice";
import { WarehouseStockProvider } from "@core/src/features/products/presentation/warehouse-stock";
import { requirePagePermission, requireActionPermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";
import { ProductReadView } from "@core/src/features/products/presentation/product-read-view";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loader({ context, params, request }: LoaderFunctionArgs) {
  requirePagePermission(context, "products.view");
  if (!params.productId || !uuid.test(params.productId)) throw new Response("Not found", { status: 404 });
  const { company, permissions } = context.get(privateUserContext);
  // A refusal of the warehouse is not a failed read: it is thrown before the block that answers 503.
  const places = await requireStockPlaces(context);
  const canManage = permissions.includes("products.manage");
  const { scope, selected } = pageStock(context, places, new URL(request.url).searchParams.get("warehouseId"), canManage);
  try {
    const result = await productEditing.get(params.productId as ProductId, scope);
    if (!result.success) throw new Response("La imagen no está disponible.", { status: 503 });
    if (!result.data) throw new Response("Not found", { status: 404 });
    const detail = toProductDetailResponse(result.data, permissions.includes("products.view_cost"));
    return {
      canManage,
      warehouses: offeredWarehouses(places),
      selected,
      noWarehouse: places.warehouses.length === 0,
      product: detail.product,
      categories: result.data.categories.map(({ id, name }) => ({ id, name })),
      catalog: companyPath(new URL(request.url).pathname, company.country, "/products"),
      saved: new URL(request.url).searchParams.get("saved") === "1",
      created: new URL(request.url).searchParams.get("created") === "1",
      catalogEmptied: new URL(request.url).searchParams.get("catalogEmptied") === "1",
    };
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    log.error({ event: "unable_to_load_product", err: cause }, "unable_to_load_product");
    throw new Response("No se pudo cargar el producto. Inténtalo de nuevo.", { status: 503 });
  }
}

/**
 * Whose units the page shows: the warehouse in the address, or all of the person's added up. Who changes products and has only one edits that one's counts,
 * so the page opens on it.
 */
function pageStock(context: LoaderFunctionArgs["context"], places: Workplaces, named: string | null, canManage: boolean) {
  if (!places.enabled) return { scope: requireStockScope(context, places, named, "read_product"), selected: null };
  if (!canManage || (named === null && places.warehouses.length > 1)) return { scope: requireStockScope(context, places, named, "read_product"), selected: named };
  const warehouse = adjustableWarehouse((named ?? places.warehouses[0]?.id ?? places.main.warehouse.id) as WarehouseId, places);
  if (warehouse.success) return { scope: [warehouse.data.id as WarehouseId], selected: warehouse.data.id as string };
  logPageRefusal(context, "read_product", warehouse.error);
  throw refusedWarehouse();
}

/** The currency of the product, read only when a sale price refusal has an amount to write. */
async function currencyOfRefusedSalePrice(error: { code: string }, productId: ProductId, scope: readonly WarehouseId[]): Promise<string | undefined> {
  const issues = "issues" in error ? error.issues as readonly { reason: string }[] : [];
  if (!issues.some((issue) => issue.reason === "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE")) return undefined;
  try {
    const result = await productEditing.get(productId, scope);
    // Only the currency is read, so the cost does not travel.
    return result.success && result.data ? toProductDetailResponse(result.data, false).product.currency : undefined;
  } catch { return undefined; }
}

export async function action({ request, context, params }: ActionFunctionArgs): Promise<Response | SaveFeedback> {
  requireActionPermission(context, request, "products.manage");
  const language = languageForLocale(new URL(request.url).pathname.split("/")[1]);
  if (!params.productId || !uuid.test(params.productId)) throw new Response("Not found", { status: 404 });
  const parsed = parseRequestJson(saveProductRequestSchema, await request.text(), "Invalid product update");
  if (!parsed.success) return saveFeedback(parsed.error, language);
  const company = context.get(privateUserContext).company;
  try {
    const userId = context.get(privateUserContext).user.id as UserId;
    const places = await requireStockPlaces(context);
    const warehouse = writtenWarehouse(parsed.data.warehouseId, saveNeedsWarehouse(parsed.data), places);
    if (!warehouse.success) {
      logPageRefusal(context, "save_product", warehouse.error);
      const { stock, warehouseStock } = resources[language].translation;
      return { errors: { form: warehouse.error.code === "WAREHOUSE_NOT_ALLOWED" ? warehouseStock.lost : stock.notSaved }, issues: [] };
    }
    // The answer of a save shows the warehouse it wrote, or every one of the person's when it wrote no stock.
    const scope = warehouse.data ? [warehouse.data] : places.warehouses.map(({ id }) => id as WarehouseId);
    const result = await productEditing.save({ ...toSaveInput(params.productId as ProductId, parsed.data), warehouseId: warehouse.data }, userId, scope);
    if (!result.success) {
      const where = refusedForStock(result.error) ? await variantStockWhere(parsed.data.deletedVariantIds, places) : undefined;
      return saveFeedback(result.error, language, await currencyOfRefusedSalePrice(result.error, params.productId as ProductId, scope), where);
    }
    const catalogEmptied = await resolveCatalogEmptied(result.data, { companyId: company.id as CompanyId }, catalogStorefront.describe);
    return redirect(`${companyPath(new URL(request.url).pathname, company.country, `/products/${result.data.detail.product.id}`)}?saved=1${places.enabled && parsed.data.warehouseId ? `&warehouseId=${parsed.data.warehouseId}` : ""}${catalogEmptied ? "&catalogEmptied=1" : ""}`);
  } catch (cause) {
    log.error({ event: "unable_to_update_product", err: cause }, "unable_to_update_product");
    return { errors: { inDoubt: resources[language].translation.productEditor.inDoubtSave }, issues: [] };
  }
}

// A request that never reached the server is a connection problem; a gateway failure after it left is an uncertain result. Redirects and client errors keep their usual handling.
export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    const { productEditor } = resources[languageForLocale(new URL(request.url).pathname.split("/")[1])].translation;
    const errors = lost === "offline" ? { form: productEditor.offline } : { inDoubt: productEditor.inDoubtSave };
    return data<SaveFeedback>({ errors, issues: [] }, { status: lostResponseStatus });
  }
}

const variantActionPath = /\/products\/[^/]+\/variants\/[^/]+$/;

/**
 * A rejected save leaves the form as it is: reloading is the seller's decision. The variant modal's update and status answer the variant itself and neither
 * changes `structureVersion` nor `updatedAt`, so the loader does not run and the form keeps its pending edits; after a delete the default reload runs once.
 */
export function shouldRevalidate({ actionResult, defaultShouldRevalidate, formAction, json }: { actionResult?: unknown; defaultShouldRevalidate: boolean; formAction?: string; json?: unknown }) {
  if (formAction && variantActionPath.test(formAction)) {
    const intent = json && typeof json === "object" && "intent" in json ? json.intent : undefined;
    const refused = actionResult && typeof actionResult === "object" && "failed" in actionResult;
    return intent === "update" || intent === "status" || refused ? false : defaultShouldRevalidate;
  }
  return actionResult && typeof actionResult === "object" && "errors" in actionResult ? false : defaultShouldRevalidate;
}

export default function ProductDetail() {
  const loaded = useLoaderData<typeof loader>();
  // Every run of the loader reads the stock per warehouse again: a save can leave the figures on screen equal and change another warehouse's.
  const [run, setRun] = useState({ loaded, count: 0 });
  if (run.loaded !== loaded) setRun({ loaded, count: run.count + 1 });
  const page = loaded.canManage ? <ProductEditor {...loaded} /> : <ProductReadView product={loaded.product} categories={loaded.categories} catalog={loaded.catalog} noStock={loaded.noWarehouse} warehouses={loaded.warehouses ? { options: loaded.warehouses, initial: loaded.selected } : undefined} />;
  const notice = loaded.noWarehouse && <PageContainer><NoWarehouseNotice /></PageContainer>;
  // With the feature off nothing about warehouses shows.
  if (!loaded.warehouses || loaded.noWarehouse) return <>{notice}{page}</>;
  return <WarehouseStockProvider key={loaded.product.id} productId={loaded.product.id} revision={String(run.count)}>{page}</WarehouseStockProvider>;
}

function ProductEditor({ product, categories, catalog, saved, created, catalogEmptied, warehouses, selected }: Awaited<ReturnType<typeof loader>>) {
  const { t } = useTranslation();
  const actionData = useActionData<typeof clientAction>();
  const submit = useSubmit();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const [reloads, setReloads] = useState(0);
  // The deleted variant's confirmation lives in the page: the product reloads and the form remounts without the variant.
  const [variantDeleted, setVariantDeleted] = useState(false);
  const variantFetcher = useFetcher<VariantOutcome>({ key: variantFetcherKey });
  const deletedAnswer = variantFetcher.data && "deleted" in variantFetcher.data ? variantFetcher.data : undefined;
  const [seenDeleted, setSeenDeleted] = useState<unknown>();
  if (deletedAnswer && deletedAnswer !== seenDeleted) { setSeenDeleted(deletedAnswer); setVariantDeleted(true); }
  const [dismissed, setDismissed] = useState<unknown>();
  const feedback = actionData && "errors" in actionData && actionData !== dismissed ? actionData : undefined;
  const pending = navigation.state === "submitting";
  const single = product.options.length === 0 ? product.variants[0] : undefined;
  const values: ProductFormValues = {
    name: product.name, description: product.description ?? "", sku: single?.sku ?? "",
    salePrice: single ? single.salePrice.amount.toFixed(2) : "", purchasePrice: single?.purchasePrice ? single.purchasePrice.amount.toFixed(2) : "", initialStock: single ? String(single.stock) : "",
  };
  const originalNames = Object.fromEntries(product.options.flatMap((option) => [[option.id, option.name], ...option.values.map((value) => [value.id, value.name])]));

  function save({ values: next, photos, draft, hidden, warehouseId, categories: edited }: ProductFormSubmission) {
    setVariantDeleted(false);
    submit({ ...buildSaveProductBody(draft, {
      structureVersion: product.structureVersion, name: next.name, description: next.description === "" ? null : next.description,
      photos, savedPhotoIds: product.photos.map((photo) => photo.id), visibility: visibilityToSave(product.hidden, hidden), warehouseId,
    }), ...edited === undefined ? {} : { categories: edited } }, { method: "put", encType: "application/json", action: `${catalog}/${product.id}` });
  }

  async function reload() {
    setDismissed(actionData);
    await revalidator.revalidate();
    setReloads((current) => current + 1);
  }

  // Only the framework router can prefetch routes; component tests render the page under a plain data router.
  const framework = useContext(UNSAFE_FrameworkContext);
  // Each save that lands here with «saved» opens the notice once; a later save opens it again.
  const [savedOpen, setSavedOpen] = useState(saved);
  const [savedFor, setSavedFor] = useState(product.updatedAt);
  if (savedFor !== product.updatedAt) { setSavedFor(product.updatedAt); setSavedOpen(saved); }
  const firstVariant = product.options.length > 0 ? product.variants[0] : undefined;

  return <PageContainer>
    {/* The modal's actions live in the variant route; its module is loaded now so they still run, and report a lost connection, when the seller is offline. */}
    {framework && firstVariant && <PrefetchPageLinks page={`${catalog}/${product.id}/variants/${firstVariant.id}`} />}
    <PageHeader>
      <PageHeader.Heading>
        <PageHeader.Title>{product.name}</PageHeader.Title>
      </PageHeader.Heading>
      <PageHeader.Actions><Button asChild variant="outline"><Link to={catalog}>{t("products.backProducts")}</Link></Button></PageHeader.Actions>
    </PageHeader>
    <SuccessToast open={savedOpen} onOpenChange={setSavedOpen} duration={catalogEmptied ? 12000 : 6000}
      action={created ? { altText: t("products.createAnother"), element: <Button asChild variant="outline" size="sm" className="justify-self-start"><Link to={`${catalog}/new`}>{t("products.createAnother")}</Link></Button> } : undefined}>
      {t("products.saved")}{catalogEmptied && <> {t("products.catalogEmptied")}</>}</SuccessToast>
    {variantDeleted && <Alert variant="success" className="mt-5"><AlertDescription>{t("variantDetail.variantDeleted")}</AlertDescription></Alert>}
    <ProductForm key={`${product.updatedAt}:${product.structureVersion}:${categories.map((category) => category.id).join(",")}:${selected}:${reloads}`} warehouses={warehouses ? { options: warehouses, initial: selected } : undefined} currency={product.currency} cancelTo={catalog} feedback={feedback} pending={pending} values={values}
      draft={draftFromProduct(product)} hidden={product.hidden} categories={categories} categoriesHref={`${catalog}/categories?form=1`} originalNames={originalNames} variantActions={{ product, action: (variantId) => `${catalog}/${product.id}/variants/${variantId}` }} submitLabel={t("products.saveChanges")} photos={product.photos} onSave={save} onReload={reload} />
  </PageContainer>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const location = useLocation();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  const missing = isRouteErrorResponse(error) && error.status === 404;
  return (
    <ErrorState
      title={missing ? t("products.missing") : t("products.loadProductError")}
      description={missing ? t("products.missingDescription") : t("common.retry")}
      action={
        <Button asChild variant="outline">
          <a href={missing ? localizedPath(location.pathname, "/dashboard") : ""}>{missing ? t("products.backHome") : t("products.retry")}</a>
        </Button>
      }
    />
  );
}
