import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ValidationError, ValidationIssue } from "@core/src/features/products/domain/errors";
import type { ImageId, ProductPhotos } from "@core/src/features/products/domain/product";

/** Mirrors `productPhotoLimits` of the shared contract; the domain does not import contracts, and a test keeps both equal. */
export const productPhotoLimits = { maxPhotos: 8 } as const;

/** Where a photo list lives in the product: the general list or the list of one option value (by its place in the request). */
export type PhotoListRef = Readonly<{ kind: "product" }> | Readonly<{ kind: "value"; optionIndex: number; valueIndex: number; valueId: string }>;
/** A list as it ends up after the save; `sent` tells whether the request carried it, so only sent lists receive issues. */
export type PhotoList = Readonly<{ ref: PhotoListRef; ids: ProductPhotos; sent: boolean }>;

const invalid = (issues: readonly ValidationIssue[]) => err<ValidationError>({ code: "VALIDATION_ERROR", message: "Invalid photos", issues: issues as unknown as ValidationError["issues"] });

/** At most the limit and no repeats; a longer list is reported at once, without scanning it. */
export function parseProductPhotos(ids: readonly ImageId[]): Result<ProductPhotos, ValidationError> {
  const maximum = productPhotoLimits.maxPhotos;
  if (ids.length > maximum) return invalid([{ scope: "product", field: "photoIds", reason: "TOO_MANY_PHOTOS", maximum, message: "Too many photos" }]);
  const seen = new Set<ImageId>();
  const issues = ids.flatMap((id, index): ValidationIssue[] => {
    if (seen.has(id)) return [{ scope: "photo", field: "photoIds", index, reason: "DUPLICATE_PHOTO", message: "Repeated photo" }];
    seen.add(id);
    return [];
  });
  return issues.length ? invalid(issues) : ok([...ids] as unknown as ProductPhotos);
}

export const primaryPhoto = (photos: ProductPhotos): ImageId | null => photos[0] ?? null;

export const samePhotos = (a: ProductPhotos, b: ProductPhotos): boolean => a.length === b.length && a.every((id, index) => id === b[index]);

export const emptyPhotos = [] as unknown as ProductPhotos;

type PhotoIssueReason = Extract<ValidationIssue, { field: "photoIds" }>["reason"];

/** The issue of one photo (or of the whole list when `index` is absent) in the scope of its list. */
function listIssue(ref: PhotoListRef, reason: PhotoIssueReason, index: number | undefined, maximum?: number): ValidationIssue {
  const detail = { field: "photoIds", reason, ...index === undefined ? {} : { index }, ...maximum === undefined ? {} : { maximum } };
  const message = reason === "TOO_MANY_PHOTOS" ? "Too many photos" : reason === "DUPLICATE_PHOTO" ? "Repeated photo" : "Photo is unavailable";
  if (ref.kind === "value") return { scope: "value", optionIndex: ref.optionIndex, valueIndex: ref.valueIndex, valueId: ref.valueId, message, ...detail } as ValidationIssue;
  return (index === undefined ? { scope: "product", message, ...detail } : { scope: "photo", message, index, ...detail }) as ValidationIssue;
}

/** `parseProductPhotos` with the issues placed in the scope of the list they belong to. */
export function parseListPhotos(ref: PhotoListRef, ids: readonly ImageId[]): Result<ProductPhotos, ValidationError> {
  const parsed = parseProductPhotos(ids);
  if (parsed.success || ref.kind === "product") return parsed;
  const issues = parsed.error.issues.map((issue) => listIssue(ref, issue.reason as PhotoIssueReason, "index" in issue ? issue.index : undefined, "maximum" in issue ? issue.maximum : undefined));
  return invalid(issues);
}

/**
 * The cross-list rule: an image belongs to one list of the product. Lists come in product order (general, then options and values as sent).
 * A repeat is reported on the later occurrence when its list was sent, else on the earlier one when that was sent; two untouched lists are stored consistent.
 */
export function checkProductImages(lists: readonly PhotoList[]): readonly ValidationIssue[] {
  const first = new Map<ImageId, Readonly<{ list: PhotoList; index: number }>>();
  const issues: ValidationIssue[] = [];
  for (const list of lists) {
    list.ids.forEach((id, index) => {
      const earlier = first.get(id);
      if (!earlier) { first.set(id, { list, index }); return; }
      if (list.sent) issues.push(listIssue(list.ref, "DUPLICATE_PHOTO", index));
      else if (earlier.list.sent) issues.push(listIssue(earlier.list.ref, "DUPLICATE_PHOTO", earlier.index));
    });
  }
  return issues;
}

/** Sent ids that the company does not have (`known` holds the stored ones and the ones the lookup found). */
export function unavailablePhotoIssues(lists: readonly PhotoList[], known: ReadonlySet<ImageId>): readonly ValidationIssue[] {
  return lists.filter((list) => list.sent).flatMap((list) => list.ids.flatMap((id, index): ValidationIssue[] => known.has(id) ? [] : [listIssue(list.ref, "PHOTO_NOT_FOUND", index)]));
}
