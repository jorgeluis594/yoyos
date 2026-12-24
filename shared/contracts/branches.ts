import { z } from "zod";

/** A client that sends this header as `1` knows branches; without it core takes the request for an installed app. It grants nothing. */
export const branchesHeader = "x-branches";

/** Limits of one business (initial values, adjustable). */
export const maxBranches = 20;
export const maxWarehouses = 20;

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
