import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { CatalogSubdomain } from "@shared/catalog-subdomain";
import { products, type AssistantReadOperation } from "@core/src/features/products/composition";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { catalogStorefront, storeUrl, type StorefrontState } from "@core/src/features/catalog";
import type { Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { stockLevelOf } from "@core/src/features/products/domain/stock-level";
import type { AssistantSearchOutcome, SearchedProduct, SearchForAssistantError } from "@core/src/features/products/application/search-for-assistant";
import type { AssistantCategory } from "@core/src/features/products/application/list-categories-for-assistant";
import type { FoundProduct } from "@core/src/features/products/application/find-for-assistant";
import type { AssistantReadError } from "@core/src/features/products/application/assistant-read";
import { publicImageUrl } from "@core/src/shared/images";
import { authIssuer } from "@core/src/shared/infrastructure/auth";
import { log } from "@core/src/shared/infrastructure/logger";
import { createReadSlots } from "@core/src/composition/assistant-read-slots";
import { readStorePlaces, storeStockScope, type ReadStorePlaces } from "@core/src/composition/assistant-places";
import type { StorePlaces } from "@core/src/features/assistants/domain/places";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import type {
  ProductReferenceRequest, ProductSearchAnswer, ProductSearchRequest, ProductToolsDependencies,
} from "@core/src/features/assistants/presentation/tools/products-tools";
import { productReadFailureMessage } from "@core/src/features/assistants/presentation/tools/products-texts";
import type {
  ProjectableActive, ProjectablePhoto, ProjectableProduct, ProjectableProductSummary, ProjectableSku, ProjectableStorefront, ProjectableValueRejection,
} from "@core/src/features/assistants/domain/product-projection";

type ReadError = Readonly<{ code: string; message: string }>;
type Snapshot = <T, E extends ReadError>(work: () => Promise<Result<T, E>>, operation: AssistantReadOperation) => Promise<Result<T, E | AssistantReadError>>;

/** What the capabilities need of products and catalog; `productToolsDependencies` binds the composed operations, tests bind fakes. */
export type ProductCapabilityPorts = Readonly<{
  snapshot: Snapshot;
  describe: (companyId: AssistantAccess["companyId"]) => Promise<Result<StorefrontState, ReadError>>;
  /** The store's warehouses, whose stock the call adds up; read before the snapshot, so its statements are not the snapshot's. */
  readPlaces: ReadStorePlaces;
  /** A product's units in each warehouse of the scope, for Ver producto in a store with warehouses. */
  stockByWarehouse: (productId: ProductId, scope: StockScope) => ReturnType<typeof products.readStockByWarehouse>;
  search: (request: ProductSearchRequest, scope: StockScope) => Promise<Result<AssistantSearchOutcome, SearchForAssistantError>>;
  find: (reference: ProductReferenceRequest, scope: StockScope) => Promise<Result<FoundProduct | null, AssistantReadError>>;
  listCategories: (currency: StorefrontState["currency"]) => Promise<Result<readonly AssistantCategory[], AssistantReadError>>;
  photoUrl: (storageKey: string) => Promise<string | null>;   // from the storage key, no network; null when the address cannot be built
  storeUrl: (subdomain: string, path?: string) => string;
  appLink: (productId: string) => string;
  slots: number;                                // product reads in flight at once, per process
  slotWaitMs: number;                           // how long a call waits for a slot before answering the reading-failure text
}>;

const failure = (): ToolRunError => ({ code: "FAILURE", message: productReadFailureMessage });

function projectRejection(rejection: Extract<SearchForAssistantError, { code: "VALUE_REJECTED" }>["rejection"]): ProjectableValueRejection {
  if (rejection.kind === "no_options") return rejection;
  const vocabulary = rejection.vocabulary.map(({ name, values }) => ({ name, values: values.map((value) => value.name) }));
  return { ...rejection, vocabulary };
}

const skuOf = (count: number, sku: string | null): ProjectableSku => (count === 1 ? { kind: "single", sku } : { kind: "several" });

function activeOf(product: Product): ProjectableActive {
  const active = product.variants.filter((variant) => variant.status === "active");
  const [first] = active;
  if (!first) return { kind: "none", sku: skuOf(product.variants.length, product.variants.map((variant) => variant.sku ?? null).filter((sku) => sku !== null).sort().at(-1) ?? null) };
  const prices = active.map((variant) => variant.salePrice.amount);
  const quantities = active.map((variant) => variant.stock.quantity);
  const totalStock = quantities.reduce((sum, quantity) => sum + quantity, 0);
  const minSalePrice: Money = { amount: Math.min(...prices), currency: first.salePrice.currency };
  return {
    kind: "some", minSalePrice, hasDifferentPrices: new Set(prices).size > 1, totalStock,
    soldOut: quantities.filter((quantity) => stockLevelOf(quantity) === "sold_out").length, low: quantities.filter((quantity) => stockLevelOf(quantity) === "low").length,
    onlyLevel: active.length === 1 ? stockLevelOf(totalStock) : null,
    sku: skuOf(active.length, active.map((variant) => variant.sku ?? null).filter((sku) => sku !== null).sort().at(-1) ?? null),
  };
}

function projectStorefront(state: StorefrontState, makeUrl: ProductCapabilityPorts["storeUrl"]): ProjectableStorefront {
  if (state.catalog.kind === "published") return { currency: state.currency, catalog: { kind: "published", storeLink: makeUrl(state.catalog.subdomain) } };
  return { currency: state.currency, catalog: { kind: state.catalog.kind } };
}

export function createProductToolsDependencies(ports: ProductCapabilityPorts): ProductToolsDependencies {
  const slots = createReadSlots(ports.slots, ports.slotWaitMs);

  const customerLink = (state: StorefrontState, productId: string, currency: string, offered: boolean): string | null =>
    state.catalog.kind === "published" && offered && currency === state.currency ? ports.storeUrl(state.catalog.subdomain, `/productos/${productId}`) : null;

  function summaryOf(item: SearchedProduct, state: StorefrontState): ProjectableProductSummary {
    return {
      id: item.id, name: item.name, hidden: item.hidden, categories: item.categories, variantCount: item.variantCount, inactiveCount: item.inactiveCount, active: item.active,
      customerLink: customerLink(state, item.id, item.currency, !item.hidden && item.active.kind === "some"),
      matching: item.matching && { total: item.matching.total, variants: item.matching.variants.map(({ values, sku, salePrice, stock, level }) => ({ values, sku, salePrice, stock, level })) },
    };
  }

  async function photosOf(found: FoundProduct): Promise<readonly ProjectablePhoto[]> {
    return Promise.all(found.product.photoIds.map(async (id, position): Promise<ProjectablePhoto> => {
      const source = found.photoSources.get(id);
      return { id, placement: { kind: "general", position }, url: source === undefined ? null : await urlOf(source.storageKey) };
    }));
  }

  async function urlOf(storageKey: string): Promise<string | null> {
    try {
      return await ports.photoUrl(storageKey);
    } catch {
      return null;
    }
  }

  function productOf(found: Product, searchedVariantId: VariantId | null, categories: readonly string[], state: StorefrontState, photos: readonly ProjectablePhoto[]): ProjectableProduct {
    const active = activeOf(found);
    const valueName = (variant: Product["variants"][number]) => found.options.map((option) => option.values.find((value) => value.id === variant.combination[option.id])?.name ?? "");
    return {
      id: found.id, name: found.name, hidden: found.hidden, description: found.description ?? null, categories,
      options: found.options.map((option) => ({ name: option.name, values: option.values.map((value) => value.name) })),
      active, customerLink: customerLink(state, found.id, found.currency, !found.hidden && active.kind === "some"),
      variants: found.variants.map((variant) => ({
        values: valueName(variant), sku: variant.sku ?? null, salePrice: variant.salePrice, stock: variant.stock.quantity, level: stockLevelOf(variant.stock.quantity),
        purchasePrice: variant.purchasePrice ?? null, isActive: variant.status === "active", searched: variant.id === searchedVariantId,
      })),
      photos,
    };
  }

  /** The store's places, or the logged reading-failure answer. */
  async function placesFor(tool: string, access: AssistantAccess): Promise<Result<StorePlaces, ToolRunError>> {
    const places = await ports.readPlaces(access.companyId);
    if (places.success) return places;
    log.error({ event: "assistant_tool_failed", companyId: access.companyId, connectionId: access.connectionId, tool, errorCode: places.error.code }, "assistant_tool_failed");
    return err(failure());
  }

  /** The product with the units of each warehouse, read in its own snapshot so the detail read keeps its statement budget. */
  async function withWarehouses(product: ProjectableProduct, found: Product, places: StorePlaces, access: AssistantAccess): Promise<Result<ProjectableProduct, ToolRunError>> {
    if (!places.enabled) return ok(product);
    const units = await guarded("ver_producto", "detail", access, () => ports.stockByWarehouse(found.id, storeStockScope(places)));
    if (!units.success) return units;
    const names = new Map(places.warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
    const byVariant = new Map(units.data.map((variant) => [variant.variantId, variant.units]));
    return ok({
      ...product, warehouses: places.warehouses.map((warehouse) => warehouse.name),
      // `productOf` keeps the order of the product's variants.
      variants: product.variants.map((variant, index) => ({
        ...variant, byWarehouse: (byVariant.get(found.variants[index]!.id) ?? []).map((unit) => ({ warehouse: names.get(unit.warehouseId) ?? "", stock: unit.quantity })),
      })),
    });
  }

  /** Takes a slot, runs one budgeted snapshot, and turns any read failure into the logged reading-failure answer. */
  async function guarded<T>(tool: string, operation: AssistantReadOperation, access: AssistantAccess, work: () => Promise<Result<T, ReadError | SearchForAssistantError>>): Promise<Result<T, ToolRunError>> {
    const slot = await slots.acquire();
    if (!slot) {
      log.warn({ event: "assistant_product_reads_busy", companyId: access.companyId, connectionId: access.connectionId, tool, waitedMs: ports.slotWaitMs }, "assistant_product_reads_busy");
      return err(failure());
    }
    try {
      // `work` answers the business refusals (VALUE_REJECTED and the like) as `ok` kinds before returning, so only read failures reach the snapshot as errors;
      // any other error code that got here is logged below with its own code and answered with the reading-failure text (the schema already stops INVALID_PRICE and INVALID_PAGE).
      const read = await ports.snapshot(work as () => Promise<Result<T, ReadError>>, operation);
      if (read.success) return read;
      log.error({ event: "assistant_tool_failed", companyId: access.companyId, connectionId: access.connectionId, tool, errorCode: read.error.code }, "assistant_tool_failed");
      return err(failure());
    } finally {
      slot.release();
    }
  }

  return {
    appLink: ports.appLink,
    async listCategories(access) {
      return guarded("ver_categorias", "categories", access, async () => {
        const described = await ports.describe(access.companyId);
        if (!described.success) return described;
        const categories = await ports.listCategories(described.data.currency);
        if (!categories.success) return categories;
        return ok({ storefront: projectStorefront(described.data, ports.storeUrl), categories: categories.data });
      });
    },
    async search(request, access) {
      const places = await placesFor("buscar_productos", access);
      if (!places.success) return places;
      return guarded<ProductSearchAnswer>("buscar_productos", "search", access, async () => {
        const described = await ports.describe(access.companyId);
        if (!described.success) return described;
        const state = described.data;
        const storefront = projectStorefront(state, ports.storeUrl);
        const found = await ports.search(request, storeStockScope(places.data));
        if (found.success) {
          if ("kind" in found.data) return ok({ storefront, kind: "unknown_category", categories: found.data.categories });
          const { items, page, total, storeHasProducts } = found.data;
          return ok({ storefront, kind: "page", items: items.map((item) => summaryOf(item, state)), page, total, storeHasProducts });
        }
        switch (found.error.code) {
          case "PRICE_RANGE_REVERSED": return ok({ storefront, kind: "price_range_reversed" });
          case "VALUE_REJECTED": return ok({ storefront, kind: "value_rejected", rejection: projectRejection(found.error.rejection) });
          default: return found;
        }
      });
    },
    async find(reference, access) {
      const places = await placesFor("ver_producto", access);
      if (!places.success) return places;
      let read: Product | null = null;
      const answer = await guarded("ver_producto", "detail", access, async () => {
        const described = await ports.describe(access.companyId);
        if (!described.success) return described;
        const state = described.data;
        const found = await ports.find(reference, storeStockScope(places.data));
        if (!found.success) return found;
        read = found.data?.product ?? null;
        const storefront = projectStorefront(state, ports.storeUrl);
        return ok({ storefront, product: found.data === null ? null : productOf(found.data.product, found.data.searchedVariantId, found.data.categories, state, await photosOf(found.data)) });
      });
      const product = read as Product | null;
      if (!answer.success || !answer.data.product || !product) return answer;
      const withUnits = await withWarehouses(answer.data.product, product, places.data, access);
      return withUnits.success ? ok({ ...answer.data, product: withUnits.data }) : withUnits;
    },
  };
}

export const productToolsDependencies: ProductToolsDependencies = createProductToolsDependencies({
  snapshot: (work, operation) => products.readForAssistant(work, operation),
  describe: (companyId) => catalogStorefront.describe(companyId),
  readPlaces: readStorePlaces,
  stockByWarehouse: (productId, scope) => products.readStockByWarehouse(productId, scope),
  search: (request, scope) => products.searchForAssistant(request, scope),
  listCategories: (currency) => products.listCategoriesForAssistant({ currency }),
  find: (reference, scope) => products.findForAssistant(reference.by === "id" ? { by: "id", id: reference.id as ProductId } : reference, scope),
  photoUrl: publicImageUrl,
  storeUrl: (subdomain, path) => storeUrl(subdomain as CatalogSubdomain, path).toString(),
  appLink: (productId) => `${authIssuer}/products/${productId}`,
  slots: 3, slotWaitMs: 300,
});
