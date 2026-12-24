import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { CreateProductRequest, SaveProductRequest, VariantStockWhere } from "@shared/contracts/products";
import { log } from "@core/src/shared/infrastructure/logger";
import { branches, type WorkplaceAccess } from "@core/src/features/branches/composition";
import { adjustableWarehouse, productStockScope, type BranchesClient, type WarehouseRefusal, type Workplaces } from "@core/src/features/branches/domain/workplaces";
import { products } from "@core/src/features/products/composition";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { StockScope, WarehouseId } from "@core/src/features/products/domain/warehouse";

/** What the API (`locals.auth`) and the web (`privateUserContext`) both know about the person of a request. */
type ReadyPerson = Readonly<{ company: Readonly<{ id: string }>; user: Readonly<{ id: string }>; permissions: WorkplaceAccess["permissions"]; features: WorkplaceAccess["features"] }>;

export const workplaceAccess = ({ company, user, permissions, features }: ReadyPerson): WorkplaceAccess =>
  ({ companyId: company.id as CompanyId, userId: user.id as UserId, permissions, features });

/** Where the person of the request sees and adjusts stock. */
export const loadStockPlaces = (access: WorkplaceAccess) => branches.loadWorkplaces(access);

/** One product or stock operation of a person, for the refusal's log. */
export type PlaceOperation = "list_products" | "read_product" | "read_stock" | "save_product" | "create_product" | "update_variant" | "list_movements" | "search_variants" | "record_adjustment";

/** An operation on a warehouse the person may not use, or without naming one when they have several. Never names or quantities. */
export function logPlaceRefused(access: WorkplaceAccess, operation: PlaceOperation, refusal: WarehouseRefusal, readsBranches: boolean) {
  log.info({ event: "place_refused", companyId: access.companyId, userId: access.userId, operation,
    reason: refusal.code === "WAREHOUSE_REQUIRED" ? "required" : "not_allowed", readsBranches }, "place_refused");
}

export type PlaceRefusalAnswer = Readonly<{ status: 400 | 409; code: "INVALID_INPUT" | "WAREHOUSE_REQUIRED" | "WAREHOUSE_NOT_ALLOWED"; message: string }>;

/** An installed app knows neither code: a warehouse it did not name is invalid input, which it already treats as final. */
export function placeRefusalAnswer(refusal: WarehouseRefusal, readsBranches: boolean): PlaceRefusalAnswer {
  if (refusal.code === "WAREHOUSE_NOT_ALLOWED") return { status: 409, code: refusal.code, message: refusal.message };
  return readsBranches ? { status: 400, code: refusal.code, message: refusal.message } : { status: 400, code: "INVALID_INPUT", message: refusal.message };
}

/** Whose units a product read adds up: the named warehouse, or every one the person sees. */
export const stockScopeOf = (named: string | undefined | null, workplaces: Workplaces, client: BranchesClient): Result<StockScope, WarehouseRefusal> =>
  productStockScope((named ?? null) as WarehouseId | null, workplaces, client);

export const createNeedsWarehouse = (request: CreateProductRequest): boolean => request.variants.some((variant) => variant.initialStock > 0);

/** A save that neither types a count nor adds units needs no warehouse. */
export const saveNeedsWarehouse = (request: SaveProductRequest): boolean =>
  request.variants.some((variant) => variant.stock !== undefined) || request.newVariants.some((variant) => variant.initialStock > 0);

/** The warehouse a request's stock goes to: resolved only when the request holds stock, `null` otherwise. */
export function writtenWarehouse(named: string | undefined | null, needed: boolean, workplaces: Workplaces): Result<WarehouseId | null, WarehouseRefusal> {
  if (!needed) return ok(null);
  const warehouse = adjustableWarehouse((named ?? null) as WarehouseId | null, workplaces);
  return warehouse.success ? ok(warehouse.data.id as WarehouseId) : err(warehouse.error);
}

/**
 * Where the units that keep these variants from being deleted are. With the feature off a warehouse is never named: units outside the main one are only
 * said to exist. `undefined` when the refusal needs no more than today's text, or when it cannot be read.
 */
export async function variantStockWhere(variantIds: readonly string[], workplaces: Workplaces): Promise<VariantStockWhere | undefined> {
  if (variantIds.length === 0) return undefined;
  // A failed read never hides the refusal it would have detailed.
  const held = await products.readVariantHoldings(variantIds as readonly VariantId[]).catch((cause: unknown) => {
    log.error({ event: "unable_to_read_variant_holdings", err: cause }, "unable_to_read_variant_holdings");
    return undefined;
  });
  if (!held?.success || held.data.length === 0) return undefined;
  if (workplaces.enabled) return { kind: "named", warehouses: held.data.map(({ name, quantity }) => ({ name, quantity })) };
  return held.data.some((holding) => holding.warehouseId !== workplaces.main.warehouse.id) ? { kind: "hidden" } : undefined;
}

/** Whether a refusal of a save or of a deletion is for units still held. */
export function refusedForStock(error: object): boolean {
  if ("code" in error && error.code === "VARIANT_HAS_STOCK") return true;
  const issues: unknown = "issues" in error ? error.issues : undefined;
  return Array.isArray(issues) && issues.some((issue: { reason?: unknown }) => issue.reason === "VARIANT_HAS_STOCK");
}
