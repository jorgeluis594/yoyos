import { z } from "zod";

// Requests are strict: an unknown field is a client bug. Responses are tolerant (`kind`, `status` and `actor.kind` are plain strings),
// so a value added later does not break a build already in the stores.

export const stockAdjustmentLimits = { lines: 50, noteLength: 500 } as const;
export const stockMovementPageSize = 20;
export const stockVariantSearchLimits = { products: 20, searchLength: 100 } as const;

export const stockMovementKinds = ["sale", "cancellation", "order_edit", "adjustment", "count_edit", "initial_stock"] as const;
export const stockMovementKindSchema = z.enum(stockMovementKinds);

const distinctVariantIds = (lines: readonly { variantId: string }[]) => new Set(lines.map((line) => line.variantId)).size === lines.length;

export const stockAdjustmentRequestSchema = z.strictObject({
  id: z.uuid(),
  lines: z.array(z.strictObject({ variantId: z.uuid(), quantity: z.number().int().safe().refine((quantity) => quantity !== 0) }))
    .min(1).max(stockAdjustmentLimits.lines).refine(distinctVariantIds),
  note: z.string().max(stockAdjustmentLimits.noteLength).nullable(),
  // Where every line adds or takes its units; absent = the person's only warehouse.
  warehouseId: z.uuid().optional(),
});
export type StockAdjustmentRequest = z.infer<typeof stockAdjustmentRequestSchema>;

export const stockAdjustmentResponseSchema = z.object({
  id: z.uuid(),
  movements: z.array(z.object({ variantId: z.uuid(), quantity: z.number().int(), resultingStock: z.number().int().nonnegative() })),
});
export type StockAdjustmentResponse = z.infer<typeof stockAdjustmentResponseSchema>;

export const stockApiErrorCodeSchema = z.enum(["INVALID_INPUT", "ADJUSTMENT_ALREADY_RECORDED", "VARIANT_NOT_FOUND", "INSUFFICIENT_STOCK",
  "INVALID_TOTAL_STOCK", "WAREHOUSE_NOT_ALLOWED", "WAREHOUSE_REQUIRED", "SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]);
export const stockApiErrorSchema = z.object({
  code: z.string().min(1), error: z.string(),
  lines: z.array(z.object({ variantId: z.string(), reason: z.string(), available: z.number().int().nonnegative().optional() }).loose()).optional(),
}).loose();
export type StockApiError = z.infer<typeof stockApiErrorSchema>;

export const stockMovementListQuerySchema = z.object({
  variantId: z.uuid().optional(), warehouseId: z.uuid().optional(), kind: stockMovementKindSchema.optional(), page: z.string().regex(/^\d+$/).transform(Number).optional(),
}).strict();

const movementVariantSchema = z.object({ id: z.uuid(), productId: z.uuid(), productName: z.string(), optionValues: z.array(z.string()),
  status: z.string(), productHidden: z.boolean() });
export const stockMovementListResponseSchema = z.object({
  items: z.array(z.object({
    id: z.uuid(), createdAt: z.iso.datetime(), kind: z.string(), saleOrigin: z.string().nullable(),
    variant: movementVariantSchema, quantity: z.number().int(), resultingStock: z.number().int().nonnegative(), note: z.string().nullable(),
    actor: z.object({ kind: z.string(), name: z.string().optional() }), order: z.object({ id: z.uuid(), number: z.number().int().positive() }).nullable(),
    /** Only with the branches feature on; the resulting stock is this warehouse's. */
    warehouse: z.object({ id: z.uuid(), name: z.string() }).optional(),
  })),
  page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative(),
  /** The filtered variant, for the filter label; null without a filter or when it does not exist. */
  variant: movementVariantSchema.nullable(),
});
export type StockMovementListResponse = z.infer<typeof stockMovementListResponseSchema>;

export const stockVariantSearchQuerySchema = z.object({ search: z.string().trim().min(1).max(stockVariantSearchLimits.searchLength), warehouseId: z.uuid().optional() }).strict();
export const stockVariantSearchResponseSchema = z.object({
  products: z.array(z.object({ id: z.uuid(), name: z.string(), hidden: z.boolean(), hasOptions: z.boolean(),
    variants: z.array(z.object({ id: z.uuid(), optionValues: z.array(z.string()), sku: z.string().nullable(), stock: z.number().int().nonnegative(), status: z.string() })) })),
});
export type StockVariantSearchResponse = z.infer<typeof stockVariantSearchResponseSchema>;
