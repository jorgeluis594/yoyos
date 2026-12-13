import { z } from "zod";
import { categoryLimits } from "@core/src/features/products/domain/category";

/** Boundary cap only: the use cases clean the name and answer the typed `TOO_LONG`, so a long name still reaches its message. */
const rawNameSchema = z.string().max(categoryLimits.nameLength * 5);

/** The body of the Categorías screen actions. */
export const categoryActionSchema = z.discriminatedUnion("intent", [
  z.strictObject({ intent: z.literal("create"), name: rawNameSchema }),
  z.strictObject({ intent: z.literal("rename"), categoryId: z.uuid(), name: rawNameSchema }),
  z.strictObject({ intent: z.literal("delete"), categoryId: z.uuid() }),
]);
export type CategoryActionBody = z.infer<typeof categoryActionSchema>;

/** What the action answers: a stable `code` the client translates. `NOT_SENT` and `IN_DOUBT` are produced by the client action. */
export type CategoryActionResult =
  | Readonly<{ ok: true; intent: "create"; kind: "created" | "existing"; category: Readonly<{ id: string; name: string }> }>
  | Readonly<{ ok: true; intent: "rename"; category: Readonly<{ id: string; name: string }> }>
  | Readonly<{ ok: true; intent: "delete" }>
  | Readonly<{ ok: false; code: "INVALID_CATEGORY_NAME"; reason: "REQUIRED" | "TOO_LONG"; maxLength?: number }>
  | Readonly<{ ok: false; code: "CATEGORY_LIMIT_REACHED"; maximum: number }>
  | Readonly<{ ok: false; code: "CATEGORY_NAME_TAKEN"; name?: string }>
  | Readonly<{ ok: false; code: "CATEGORY_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_INPUT" | "NOT_SENT" | "IN_DOUBT" }>;
