import type { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CreateProductRequest, SaveProductRequest } from "@shared/contracts/products";
import type { CreateInput } from "@core/src/features/products/application/create";
import type { SaveProductInput } from "@core/src/features/products/application/save-product";
import { parseCategoryName, type CategoryDraft, type CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

export type InputIssue = Readonly<{ field: string; reason: "INVALID_TYPE" | "UNKNOWN_FIELD" | "INVALID_ID" }>;
export type InputError =
  | Readonly<{ code: "MALFORMED_JSON"; message: string; issues: readonly [] }>
  | Readonly<{ code: "INVALID_INPUT"; message: string; issues: readonly InputIssue[] }>;

function issues(error: z.ZodError): readonly InputIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.join(".") || "form",
    reason: issue.code === "unrecognized_keys" ? "UNKNOWN_FIELD" : issue.code === "invalid_format" ? "INVALID_ID" : "INVALID_TYPE",
  }));
}

/** Validates an already parsed body with one of the shared request schemas. */
export function parseRequestValue<S extends z.ZodType>(schema: S, raw: unknown, message: string): Result<z.output<S>, InputError> {
  const result = schema.safeParse(raw);
  if (!result.success) return err({ code: "INVALID_INPUT", message, issues: issues(result.error) });
  return ok(result.data);
}

/** Parses a JSON body with one of the shared request schemas, for the web actions that do not go through Express. */
export function parseRequestJson<S extends z.ZodType>(schema: S, text: string, message: string): Result<z.output<S>, InputError> {
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { return err({ code: "MALFORMED_JSON", message: "Invalid JSON", issues: [] }); }
  return parseRequestValue(schema, raw, message);
}

/** `{ id }` is an existing category, `{ name }` one to create or reuse; a name that fails the domain rule stays in the draft so the save reports it with the other issues. */
export function toCategoryDraft(entries: NonNullable<CreateProductRequest["categories"]>): CategoryDraft {
  return entries.map((entry): CategoryDraft[number] => {
    if ("id" in entry) return { kind: "existing", id: entry.id as CategoryId };
    const name = parseCategoryName(entry.name);
    return name.success ? { kind: "named", name: name.data } : { kind: "invalid", reason: name.error.reason };
  });
}

/** The chosen photo of a new variant; the request's id becomes the domain's. */
function toNewVariant(variant: CreateProductRequest["variants"][number]): CreateInput["variants"][number] {
  const { photoId, ...rest } = variant;
  return photoId === undefined ? rest : { ...rest, photoId: photoId as ImageId };
}

/** The request without the warehouse of its stock, which the route resolves. */
export function toCreateInput(request: CreateProductRequest): Omit<CreateInput, "warehouseId"> {
  const [first, ...rest] = request.variants.map(toNewVariant);
  return {
    id: request.id as ProductId, name: request.name, description: request.description, photoIds: request.photoIds as ImageId[], hidden: request.hidden,
    ...request.categories === undefined ? {} : { categories: toCategoryDraft(request.categories) },
    currency: request.currency, options: request.options, variants: [first, ...rest],
  };
}

export function toSaveInput(productId: ProductId, request: SaveProductRequest): Omit<SaveProductInput, "warehouseId"> {
  return {
    productId, structureVersion: request.structureVersion, name: request.name, description: request.description,
    ...request.photoIds === undefined ? {} : { photoIds: request.photoIds as ImageId[] },
    ...request.hidden === undefined ? {} : { hidden: request.hidden },
    ...request.categories === undefined ? {} : { categories: toCategoryDraft(request.categories) },
    options: request.options,
    variants: request.variants.map(({ photoId, ...variant }) => ({ ...variant, id: variant.id as VariantId, ...photoId === undefined ? {} : { photoId: photoId as ImageId | null } })),
    newVariants: request.newVariants.map(toNewVariant),
    deletedVariantIds: request.deletedVariantIds as VariantId[],
  };
}
