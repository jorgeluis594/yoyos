import type { SaleProduct, VoucherOptions } from "@shared/in-store-sale";

/** One part of the catalog; the categories come only with the first one. */
export type CatalogPart = Readonly<{ products: readonly SaleProduct[]; next: string | null; categories: readonly Readonly<{ id: string; name: string }>[] | null }>;
export type CatalogQuery = Readonly<{ branchId: string | null; text: string; category: string | null; after: string | null }>;
export type StockUnits = readonly Readonly<{ variantId: string; available: number }>[];
/** Who can be named «Vendedor» and what can be issued; `null` when core could not read it. */
export type SaleOptions = Readonly<{ people: readonly Readonly<{ id: string; name: string }>[]; voucherOptions: VoucherOptions | null }>;
export type SaleReadError = Readonly<{ code: "UNAVAILABLE" | "BRANCH_NOT_ALLOWED"; message: string }>;
