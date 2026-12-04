import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** Initial values, adjustable. Constants, not environment variables: the web bundle validates with them too. */
export const categoryLimits = { nameLength: 40, perProduct: 10, perCompany: 100 } as const;

export type CategoryId = string & { readonly __brand: "CategoryId" };
/** Trimmed, inner whitespace collapsed, 1–40 code points. Why: the stored spelling with the product's cleanup. */
export type CategoryName = string & { readonly __brand: "CategoryName" };
/** Lowercase, without combining marks. Why: the uniqueness key; never shown. */
export type NormalizedCategoryName = string & { readonly __brand: "NormalizedCategoryName" };
export type Category = Readonly<{ id: CategoryId; name: CategoryName }>;
/** The panel count is a read projection the `Category` value does not carry. */
export type CategoryWithCount = Category & Readonly<{ productCount: number }>;
/** One entry of a save: an existing category or a name to create or reuse. */
export type CategoryDraftEntry = Readonly<{ kind: "existing"; id: CategoryId }> | Readonly<{ kind: "named"; name: CategoryName }>
  /** A name the request carried that fails `parseCategoryName`: it becomes an issue of the save, not a lost entry. */
  | Readonly<{ kind: "invalid"; reason: "REQUIRED" | "TOO_LONG" }>;
export type CategoryDraft = readonly CategoryDraftEntry[];
export type CategoryNameError = Readonly<{ code: "INVALID_CATEGORY_NAME"; message: string; reason: "REQUIRED" | "TOO_LONG"; maxLength?: number }>;

export function cleanCategoryName(raw: string): string {
  return raw.trim().replace(/\s+/gu, " ");
}

export function parseCategoryName(raw: string): Result<CategoryName, CategoryNameError> {
  // NFC so a decomposed accent counts, and is stored, as the single character the seller sees (the database check counts code points).
  const cleaned = cleanCategoryName(raw).normalize("NFC");
  if (!cleaned) return err<CategoryNameError>({ code: "INVALID_CATEGORY_NAME", reason: "REQUIRED", message: "Category name is required" });
  if ([...cleaned].length > categoryLimits.nameLength) {
    return err<CategoryNameError>({ code: "INVALID_CATEGORY_NAME", reason: "TOO_LONG", maxLength: categoryLimits.nameLength, message: "Category name exceeds maximum length" });
  }
  return ok(cleaned as CategoryName);
}

export function normalizeCategoryName(name: string): NormalizedCategoryName {
  return cleanCategoryName(name).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase() as NormalizedCategoryName;
}
