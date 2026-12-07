import { expect, test } from "vitest";
import { previewHome } from "@core/app/storefront/preview-home";
import { sampleCatalogCards } from "@core/src/features/store-appearance/presentation/preview-fixtures";
import type { PreviewCard, StorePreviewMessage } from "@core/app/components/store-preview/store-preview-schemas";

const appearance = { logoUrl: null, theme: "noche" } as const;
const card = (name: string, soldOut = false): PreviewCard => ({ id: name, name, imageUrl: null, price: { kind: "single", amount: { amount: 10, currency: "PEN" } }, soldOut });
const draft = (catalog: StorePreviewMessage["catalog"]): StorePreviewMessage => ({ type: "store-appearance:update", appearance, surface: "catalog", state: "review", catalog });

test("previewHome draws real cards, sample cards or no cards with a loading view, and one cart unit only when a card is not sold out", () => {
  const cards = [card("Polo"), card("Casaca")];
  const real = previewHome("Lima Studio", draft({ kind: "products", cards }));
  expect(real.data.catalog.items).toBe(cards);
  expect(real.data.store).toEqual({ name: "Lima Studio", appearance });
  expect(real.view).toEqual({ kind: "preview", loading: false, cartUnits: 1 });

  const samples = previewHome("Lima Studio", draft({ kind: "samples" }));
  expect(samples.data.catalog.items).toBe(sampleCatalogCards);
  expect(samples.view).toEqual({ kind: "preview", loading: false, cartUnits: 1 });

  const loading = previewHome("Lima Studio", draft({ kind: "loading" }));
  expect(loading.data.catalog.items).toEqual([]);
  expect(loading.view).toEqual({ kind: "preview", loading: true, cartUnits: 0 });

  expect(previewHome("Lima Studio", draft({ kind: "products", cards: [card("Polo", true)] })).view.cartUnits).toBe(0);
  expect(real.data.catalog).toMatchObject({ categories: [], total: 0, active: null, categoryId: null, q: "", page: 1, hasMore: false });
});

test("previewHome shows no announcement, hero or sections, and never the grid of every product", () => {
  const { data } = previewHome("Lima Studio", draft({ kind: "samples" }));
  expect(data.front).toEqual({ kind: "listing" });
  expect(data.content).toBeNull();
  expect(data.catalog.all).toBe(false);
});
