import { maxPlaceNameLength } from "@shared/contracts/branches";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

export type BranchId = string & { readonly __brand: "BranchId" };

/** A name of a branch or warehouse: 1 to 60 characters, trimmed. Names are compared with `comparableText`. */
export type PlaceName = string & { readonly __brand: "PlaceName" };

export function parsePlaceName(input: string): PlaceName | null {
  const name = input.trim();
  return name.length >= 1 && name.length <= maxPlaceNameLength ? (name as PlaceName) : null;
}

/** The one name the migration and the job give the main places; no screen translates it. */
export const mainBranchName = "Principal" as PlaceName;

export type WarehouseRef = Readonly<{ id: WarehouseId; name: string }>;
export type Branch = Readonly<{ id: BranchId; name: PlaceName; address: string | null; phone: string | null; isMain: boolean; warehouse: WarehouseRef }>;
