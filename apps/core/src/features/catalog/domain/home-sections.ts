import type { CatalogCard } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import { byCountThenName } from "@core/src/features/catalog/domain/category-order";

/** Structural: `products/application`'s `CatalogCategory` satisfies it, and the domain never imports that application type. */
export type RankedCategory = Readonly<{ id: CategoryId; name: string; count: number }>;

/** A titled row of the home: a category with its newest offered products. */
export type HomeSection<Card = CatalogCard> = Readonly<{ category: RankedCategory; items: readonly Card[] }>;

/**
 * A category needs `minPerCategory` offered products for a section, and its carousel shows up to `perCategory`. «Nuevo ingreso» shows the `newest`
 * cards; a home without category sections fills a «Más productos» carousel with up to `more` cards after them.
 */
export const homeSectionLimits = { newest: 4, more: 8, minPerCategory: 4, perCategory: 8, maxSections: 8 } as const;

/** Categories with at least `minPerCategory` offered products, by count desc then name (es, base), first `maxSections`; empty when none qualifies. */
export function planHomeSections(categories: readonly RankedCategory[]): readonly RankedCategory[] {
  return categories.filter(({ count }) => count >= homeSectionLimits.minPerCategory).sort(byCountThenName).slice(0, homeSectionLimits.maxSections);
}

/** Drops the sections that came back short (a product can change between the two reads). */
export function completeHomeSections(plan: readonly RankedCategory[], cards: ReadonlyMap<CategoryId, readonly CatalogCard[]>): readonly HomeSection[] {
  return plan.flatMap((category) => {
    const items = cards.get(category.id) ?? [];
    return items.length >= homeSectionLimits.minPerCategory ? [{ category, items: items.slice(0, homeSectionLimits.perCategory) }] : [];
  });
}
