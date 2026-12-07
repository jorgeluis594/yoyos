import type { StorePreviewMessage } from "@core/app/components/store-preview/store-preview-schemas";
import type { HomeView } from "@core/app/storefront/layout-types";
import type { HomeData, StorefrontCard } from "@core/app/storefront/storefront-data";
import { sampleCatalogCards } from "@core/src/features/store-appearance/presentation/preview-fixtures";

export type PreviewHome = Readonly<{ data: HomeData; view: Extract<HomeView, { kind: "preview" }> }>;

const noCards: readonly StorefrontCard[] = [];

function previewCards(catalog: StorePreviewMessage["catalog"]): readonly StorefrontCard[] {
  if (catalog.kind === "products") return catalog.cards;
  return catalog.kind === "samples" ? sampleCatalogCards : noCards;
}

/**
 * The single owner of the editor preview's data and view values. Kept apart from the public data module so the editor
 * fixtures never reach the public routes' chunks.
 */
export function previewHome(storeName: string, draft: StorePreviewMessage): PreviewHome {
  const items = previewCards(draft.catalog);
  // The cart button stands for one unit of the first card that can be added, as the real button does with one line in the cart.
  const cartUnits = items.some((card) => !card.soldOut) ? 1 : 0;
  return {
    data: {
      store: { name: storeName, appearance: draft.appearance },
      catalog: { items, hasMore: false, page: 1, q: "", categories: [], total: 0, active: null, categoryId: null, all: false },
      front: { kind: "listing" },
      content: null,
    },
    view: { kind: "preview", loading: draft.catalog.kind === "loading", cartUnits },
  };
}
