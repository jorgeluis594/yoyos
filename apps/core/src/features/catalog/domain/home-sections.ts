import type { CatalogCard } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";
import { byCountThenName } from "@core/src/features/catalog/domain/category-order";

/** Structural: `products/application`'s `CatalogCategory` satisfies it, and the domain never imports that application type. */
export type RankedCategory = Readonly<{ id: CategoryId; name: string; count: number }>;

/** A titled row of the home: a category with its newest offered products. */
export type HomeSection<Card = CatalogCard> = Readonly<{ category: RankedCategory; items: readonly Card[] }>;

export const homeSectionLimits = { newest: 8, perCategory: 4, maxSections: 8, minSections: 2 } as const;

/** Categories with at least `perCategory` offered products, by count desc then name (es, base), first `maxSections`; null below `minSections`. */
export function planHomeSections(categories: readonly RankedCategory[]): readonly RankedCategory[] | null {
  const plan = categories.filter(({ count }) => count >= homeSectionLimits.perCategory).sort(byCountThenName).slice(0, homeSectionLimits.maxSections);
  return plan.length >= homeSectionLimits.minSections ? plan : null;
}

/** Drops the sections that came back short (a product can change between the two reads); null when fewer than `minSections` remain. */
export function completeHomeSections(plan: readonly RankedCategory[], cards: ReadonlyMap<CategoryId, readonly CatalogCard[]>): readonly HomeSection[] | null {
  const sections = plan.flatMap((category) => {
    const items = cards.get(category.id) ?? [];
    return items.length >= homeSectionLimits.perCategory ? [{ category, items: items.slice(0, homeSectionLimits.perCategory) }] : [];
  });
  return sections.length >= homeSectionLimits.minSections ? sections : null;
}
