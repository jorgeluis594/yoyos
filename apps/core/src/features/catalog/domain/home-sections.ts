import type { CatalogCard } from "@core/src/features/products/domain/catalog-product";
import type { CategoryId } from "@core/src/features/products/domain/category";

/** Structural: `products/application`'s `CatalogCategory` satisfies it, and the domain never imports that application type. */
export type RankedCategory = Readonly<{ id: CategoryId; name: string; count: number }>;

/** A titled row of the home: a category with its newest offered products. */
export type HomeSection<Card = CatalogCard> = Readonly<{ category: RankedCategory; items: readonly Card[] }>;

export const homeSectionLimits = { newest: 8, perCategory: 4, maxSections: 8, minSections: 2 } as const;
