import type { StorefrontThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";
import type { StorefrontLayouts } from "@core/app/storefront/layout-types";
import { AntojoHome } from "@core/app/storefront/layouts/antojo/home";
import { AntojoProduct } from "@core/app/storefront/layouts/antojo/product";
import { BoutiqueHome } from "@core/app/storefront/layouts/boutique/home";
import { BoutiqueProduct } from "@core/app/storefront/layouts/boutique/product";
import { ClassicHome } from "@core/app/storefront/layouts/classic/home";
import { ClassicProduct } from "@core/app/storefront/layouts/classic/product";
import { NocheHome } from "@core/app/storefront/layouts/noche/home";
import { NocheProduct } from "@core/app/storefront/layouts/noche/product";
import { RosaHome } from "@core/app/storefront/layouts/rosa/home";
import { RosaProduct } from "@core/app/storefront/layouts/rosa/product";
import { RosaStoreHome } from "@core/app/storefront/layouts/rosa/store-home";
import { SuaveHome } from "@core/app/storefront/layouts/suave/home";
import { SuaveProduct } from "@core/app/storefront/layouts/suave/product";

export type { HomeLayoutProps, HomeSearchControl, HomeView, ProductLayoutProps, StoreHomeLayoutProps, StorefrontLayouts, StorefrontModules } from "@core/app/storefront/layout-types";

/** Public themes render the catalog only. */
const noModules = { homeContent: false, paymentMethods: false } as const;

/** The only way to a theme's layouts. A `Record` over `StorefrontThemeId` makes a theme without layouts a type error. */
export const storefrontLayouts: Readonly<Record<StorefrontThemeId, StorefrontLayouts>> = {
  classic: { home: ClassicHome, product: ClassicProduct, modules: noModules },
  boutique: { home: BoutiqueHome, product: BoutiqueProduct, modules: noModules },
  antojo: { home: AntojoHome, product: AntojoProduct, modules: noModules },
  suave: { home: SuaveHome, product: SuaveProduct, modules: noModules },
  noche: { home: NocheHome, product: NocheProduct, modules: noModules },
  rosa: { home: RosaHome, product: RosaProduct, storeHome: RosaStoreHome, modules: { homeContent: true, paymentMethods: true } },
};
