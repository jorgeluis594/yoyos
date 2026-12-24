import { z } from "zod";
import { maxBranchAddressLength, maxBranches, maxBranchPhoneLength, maxPlaceNameLength, maxWarehouses } from "../place-limits.js";

/** A client that sends this header as `1` knows branches; without it core takes the request for an installed app. It grants nothing. */
export const branchesHeader = "x-branches";

export { maxBranches, maxWarehouses, maxPlaceNameLength, maxBranchAddressLength, maxBranchPhoneLength };

const placeSchema = z.object({ id: z.uuid(), name: z.string() });

/** `GET /api/workplaces`, any active person: where they work. `sellsHere` marks the branches they may sell in. */
export const workplacesResponseSchema = z.object({
  enabled: z.boolean(),
  branches: z.array(z.object({ id: z.uuid(), name: z.string(), isMain: z.boolean(), sellsHere: z.boolean(), warehouse: placeSchema })),
  warehouses: z.array(placeSchema),
});

/** The branch of an order and the warehouse its figures come from; `warehouse` is null when the order is cancelled. */
export const orderPlaceSchema = z.strictObject({ branch: placeSchema, warehouse: placeSchema.nullable() });

export type WorkplacesResponse = z.infer<typeof workplacesResponseSchema>;
export type OrderPlace = z.infer<typeof orderPlaceSchema>;

// «Sucursales» (web only, `branches.manage`). Core trims and validates names; a repeated `id` answers what is already stored.
const writtenName = z.string().max(500);
const branchDetails = { name: writtenName, address: z.string().max(500), phone: z.string().max(100), warehouseId: z.uuid() };
export const createBranchRequestSchema = z.strictObject({ id: z.uuid(), ...branchDetails });
/** Without `warehouseId` the branch keeps the one it has: an edit that does not move it never brings back an older one. */
export const updateBranchRequestSchema = z.strictObject({ ...branchDetails, warehouseId: branchDetails.warehouseId.optional() });
export const createWarehouseRequestSchema = z.strictObject({ id: z.uuid(), name: writtenName });
export const renameWarehouseRequestSchema = z.strictObject({ name: writtenName });
export const savedPlaceResponseSchema = z.object({ id: z.uuid() });

export const placesResponseSchema = z.object({
  branches: z.array(z.object({ id: z.uuid(), name: z.string(), address: z.string().nullable(), phone: z.string().nullable(), isMain: z.boolean(), warehouse: placeSchema })),
  warehouses: z.array(z.object({ id: z.uuid(), name: z.string(),
    /** Names of the branches that use it. */
    branches: z.array(z.string()), hasMovements: z.boolean(), hasStock: z.boolean() })),
});

export type CreateBranchRequest = z.infer<typeof createBranchRequestSchema>;
export type CreateWarehouseRequest = z.infer<typeof createWarehouseRequestSchema>;
export type PlacesResponse = z.infer<typeof placesResponseSchema>;
export type PlaceBranch = PlacesResponse["branches"][number];
export type PlaceWarehouse = PlacesResponse["warehouses"][number];
