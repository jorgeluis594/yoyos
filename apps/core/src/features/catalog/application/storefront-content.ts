import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import {
  mergeStorefrontContent,
  type ImageId, type StorefrontContent, type StorefrontContentChange, type StorefrontContentError, type StorefrontContentField, type StoredStorefrontContent,
} from "@core/src/features/catalog/domain/storefront-content";

export type OperationsAccess = Readonly<{ companyId: CompanyId }>;
export type CatalogContentAccess = Readonly<{ companyId: CompanyId }>;

export type ReadStorefrontContentError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type ReadStorefrontContentDependencies = Readonly<{
  /** One statement: the row joined to its hero `Image`; `heroStorageKey` is null without a hero. */
  load: (companyId: CompanyId) => Promise<Result<Readonly<{ content: StoredStorefrontContent; heroStorageKey: string | null }> | null, ReadStorefrontContentError>>;
  /** Computed from the storage key without a query; null when storage is not configured. */
  publicImageUrl: (storageKey: string) => Promise<string | null>;
}>;

export async function readStorefrontContent(access: CatalogContentAccess, deps: ReadStorefrontContentDependencies): Promise<Result<StorefrontContent | null, ReadStorefrontContentError>> {
  const loaded = await deps.load(access.companyId);
  if (!loaded.success) return loaded;
  if (!loaded.data) return ok(null);
  const { content, heroStorageKey } = loaded.data;
  const url = content.hero && heroStorageKey ? await deps.publicImageUrl(heroStorageKey) : null;
  return ok({ ...content, hero: content.hero && url ? { url, alt: content.hero.alt } : null });
}

export type SetStorefrontContentError = StorefrontContentError
  | Readonly<{ code: "COMPANY_NOT_FOUND" | "INVALID_IMAGE" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type SetStorefrontContentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, SetStorefrontContentError>>) => Promise<Result<T, SetStorefrontContentError>>;
  companyExists: (companyId: CompanyId) => Promise<Result<boolean, SetStorefrontContentError>>;
  findForUpdate: (companyId: CompanyId) => Promise<Result<StoredStorefrontContent | null, SetStorefrontContentError>>;
  /** A database read under the tenant context: whether the image is an available image of this company. */
  imageOwned: (companyId: CompanyId, imageId: ImageId) => Promise<Result<boolean, SetStorefrontContentError>>;
  save: (companyId: CompanyId, content: StoredStorefrontContent) => Promise<Result<null, SetStorefrontContentError>>;
}>;
/** `content` is what the company's row holds after the call, so the caller reports from it and not from a second read. */
export type SetStorefrontContentResult = Readonly<{ change: "created" | "updated" | "unchanged"; changedFields: readonly StorefrontContentField[]; content: StoredStorefrontContent }>;

export function setStorefrontContent(input: StorefrontContentChange, access: OperationsAccess, deps: SetStorefrontContentDependencies): Promise<Result<SetStorefrontContentResult, SetStorefrontContentError>> {
  return deps.transaction<SetStorefrontContentResult>(access.companyId, async (): Promise<Result<SetStorefrontContentResult, SetStorefrontContentError>> => {
    const exists = await deps.companyExists(access.companyId);
    if (!exists.success) return exists;
    if (!exists.data) return err({ code: "COMPANY_NOT_FOUND", message: "Company not found" });
    if (input.hero) {
      const owned = await deps.imageOwned(access.companyId, input.hero.imageId);
      if (!owned.success) return owned;
      if (!owned.data) return err({ code: "INVALID_IMAGE", message: "Hero image does not belong to the company" });
    }
    const current = await deps.findForUpdate(access.companyId);
    if (!current.success) return current;
    const merged = mergeStorefrontContent(current.data, input);
    // Nothing differs from what is stored (or from the empty content when there is no row): no write.
    if (merged.changedFields.length === 0) return ok({ change: "unchanged", changedFields: [], content: merged.content });
    const saved = await deps.save(access.companyId, merged.content);
    if (!saved.success) return saved;
    return ok({ change: current.data === null ? "created" : "updated", changedFields: merged.changedFields, content: merged.content });
  });
}
