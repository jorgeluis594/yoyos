import type { ComponentType } from "react";
import type { HomeData, ProductData, StoreHomeData } from "@core/app/storefront/storefront-data";
import type { CatalogSearchControl } from "@core/app/storefront/use-catalog-search";
import type { ProductPurchase } from "@core/app/storefront/use-product-purchase";

/** The home renders live (router, cart) or inert (editor preview); a union avoids boolean flags spread across blocks. */
export type HomeView =
  | Readonly<{ kind: "live"; companyId: string; search: CatalogSearchControl }>
  | Readonly<{ kind: "preview"; loading: boolean; cartUnits: number }>;
export type HomeLayoutProps = Readonly<{ data: HomeData; view: HomeView }>;
/** The store home's field: its text only; applying it opens the listing, which owns the results. */
export type HomeSearchControl = Readonly<{ typed: string; type: (value: string) => void }>;
export type StoreHomeLayoutProps = Readonly<{ data: StoreHomeData; companyId: string; search: HomeSearchControl }>;
export type ProductLayoutProps = Readonly<{ data: ProductData; companyId: string; purchase: ProductPurchase }>;
/** What a layout renders besides the catalog. Loaders read content and payment method names only for a layout that declares them. */
export type StorefrontModules = Readonly<{ homeContent: boolean; paymentMethods: boolean }>;
export type StorefrontLayouts = Readonly<{ home: ComponentType<HomeLayoutProps>; product: ComponentType<ProductLayoutProps>;
  /** The store home at `/`; absent for a layout without one, which makes `/` redirect to `/productos`. */
  storeHome?: ComponentType<StoreHomeLayoutProps>; modules: StorefrontModules }>;
