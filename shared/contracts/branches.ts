import { z } from "zod";

/** A client that sends this header as `1` knows branches; without it core takes the request for an installed app. It grants nothing. */
export const branchesHeader = "x-branches";

/** Limits of one business (initial values, adjustable). */
export const maxBranches = 20;
export const maxWarehouses = 20;
/** Characters of the name of a branch or warehouse, trimmed, and of the optional details of a branch. */
export const maxPlaceNameLength = 60;
export const maxBranchAddressLength = 200;
export const maxBranchPhoneLength = 30;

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
export const updateBranchRequestSchema = z.strictObject(branchDetails);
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
