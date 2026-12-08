import type { StoreThemeId } from "@shared/store-themes";
import type { StorefrontLayouts } from "@core/app/storefront/layout-types";
import { AntojoHome } from "@core/app/storefront/layouts/antojo/home";
import { AntojoProduct } from "@core/app/storefront/layouts/antojo/product";
import { BoutiqueHome } from "@core/app/storefront/layouts/boutique/home";
import { BoutiqueProduct } from "@core/app/storefront/layouts/boutique/product";
import { ClassicHome } from "@core/app/storefront/layouts/classic/home";
import { ClassicProduct } from "@core/app/storefront/layouts/classic/product";
import { NocheHome } from "@core/app/storefront/layouts/noche/home";
import { NocheProduct } from "@core/app/storefront/layouts/noche/product";
import { SuaveHome } from "@core/app/storefront/layouts/suave/home";
import { SuaveProduct } from "@core/app/storefront/layouts/suave/product";

export type { HomeLayoutProps, HomeView, ProductLayoutProps, StorefrontLayouts } from "@core/app/storefront/layout-types";

/** The only way to a theme's layouts. A `Record` over `StoreThemeId` makes a theme without layouts a type error. */
export const storefrontLayouts: Readonly<Record<StoreThemeId, StorefrontLayouts>> = {
  classic: { home: ClassicHome, product: ClassicProduct },
  boutique: { home: BoutiqueHome, product: BoutiqueProduct },
  antojo: { home: AntojoHome, product: AntojoProduct },
  suave: { home: SuaveHome, product: SuaveProduct },
  noche: { home: NocheHome, product: NocheProduct },
};
