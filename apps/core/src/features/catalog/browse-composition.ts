import type { CompanyId } from "@shared/identity";
import { defaultStoreTheme } from "@shared/store-themes";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { discountCapabilities } from "@core/src/features/discounts/reads-composition";
import { products } from "@core/src/features/products/composition";
import { withMainStock } from "@core/src/features/branches/composition";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { publicStoreAppearanceSchema, type PublicStoreAppearance } from "@core/src/features/store-appearance/presentation/store-appearance-schemas";
import { ok } from "@shared/functional";
import { browseCatalog, browseStoreHome, getCatalogProduct, type BrowseCatalogInput, type CatalogAccess } from "@core/src/features/catalog/application/browse-catalog";
import { previewCatalogCards } from "@core/src/features/catalog/application/preview-catalog-cards";
import { readStoreCurrency } from "@core/src/features/catalog/infrastructure/catalog-store-repository";
import type { PublishedStorefront } from "@core/src/features/catalog/application/resolve-storefront";
import type { ProductId } from "@core/src/features/products/domain/product";

export type CatalogStoreAppearance = Readonly<{ kind: "default" | "custom" | "fallback"; appearance: PublicStoreAppearance }>;
const clasicoWithoutLogo: PublicStoreAppearance = { logoUrl: null, theme: defaultStoreTheme };

/** The look is decorative: any failure gives Clásico without logo, is logged and never hides the catalog. */
async function storeAppearanceOf(companyId: CompanyId): Promise<CatalogStoreAppearance> {
  try {
    const result = await storeAppearance.getPublic(companyId);
    if (result.kind !== "custom") return { kind: result.kind, appearance: clasicoWithoutLogo };
    const parsed = publicStoreAppearanceSchema.safeParse(result.appearance);
    if (parsed.success) return { kind: "custom", appearance: parsed.data };
    log.error({ event: "unable_to_read_catalog", companyId, operation: "read_appearance", errorCode: "INVALID_STORED_DATA" }, "unable_to_read_catalog");
  } catch (cause) {
    log.error({ event: "unable_to_read_catalog", companyId, operation: "read_appearance", errorCode: "PERSISTENCE_UNAVAILABLE", err: cause }, "unable_to_read_catalog");
  }
  return { kind: "fallback", appearance: clasicoWithoutLogo };
}

// The catalog names no warehouse: its availability is the main branch's.
const listForCatalog = (criteria: Parameters<typeof products.listForCatalog>[0]) => withMainStock(({ scope }) => products.listForCatalog(criteria, scope));
const listCatalogCategories = (input: Parameters<typeof products.listCatalogCategories>[0]) => withMainStock(({ scope }) => products.listCatalogCategories(input, scope));
const listNewestPerCategory = (criteria: Parameters<typeof products.listNewestPerCategory>[0]) => withMainStock(({ scope }) => products.listNewestPerCategory(criteria, scope));
const findForCatalog = (id: Parameters<typeof products.findForCatalog>[0], currency: Parameters<typeof products.findForCatalog>[1]) =>
  withMainStock(({ scope }) => products.findForCatalog(id, currency, scope));

const browseDependencies = (storefront: PublishedStorefront) => ({ readStore: async () => ok(storefront.store), listCatalogProducts: listForCatalog,
  listCatalogCategories, listNewestPerCategory,
  activePromotions: discountCapabilities.activePromotions });

export const catalogBrowse = {
  /** The store comes from the resolved storefront, so the request does not read it again. The listing never reads sections. */
  browse: (input: BrowseCatalogInput, storefront: PublishedStorefront) => withTenantIsolation(storefront.companyId, () =>
    browseCatalog(input, { companyId: storefront.companyId }, browseDependencies(storefront))),
  /** The store home at `/`: the newest cards, the sections or «Más productos», or `empty`. */
  storeHome: (storefront: PublishedStorefront) => withTenantIsolation(storefront.companyId, () =>
    browseStoreHome({ companyId: storefront.companyId }, browseDependencies(storefront))),
  getProduct: (productId: ProductId | null, storefront: PublishedStorefront) => withTenantIsolation(storefront.companyId, () =>
    getCatalogProduct(productId, { companyId: storefront.companyId }, { readStore: async () => ok(storefront.store), findCatalogProduct: findForCatalog,
      activePromotions: discountCapabilities.activePromotions })),
  previewCards: (access: CatalogAccess) => withTenantIsolation(access.companyId, () =>
    previewCatalogCards(access, { readStoreCurrency, listCatalogProducts: listForCatalog, activePromotions: discountCapabilities.activePromotions })),
  storeAppearance: storeAppearanceOf,
};
