import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { socialPublicationLimits } from "@shared/social-publications";
import type { SocialPublicationSummary } from "@core/src/features/social-publications/domain/social-publication";
import type { PersistenceError, StoredDataError } from "@core/src/features/social-publications/application/errors";

export type ListSocialPublicationsInput = Readonly<{ page?: number }>;
export type SocialPublicationPage = Readonly<{ items: readonly SocialPublicationSummary[]; page: number; pageSize: number; total: number; lastPage: number }>;
export type ListSocialPublicationsError = Readonly<{ code: "INVALID_PAGE"; message: string }> | PersistenceError | StoredDataError;
export type ListSocialPublicationsDependencies = Readonly<{
  /** One read snapshot for the rows, the total and the shown products. */
  readPage: (criteria: Readonly<{ offset: number; limit: number }>) => Promise<Result<Readonly<{ items: readonly SocialPublicationSummary[]; total: number }>, PersistenceError | StoredDataError>>;
}>;

/** A page past the last is not clamped here: the loader redirects when `page > lastPage`. */
export async function listSocialPublications(input: ListSocialPublicationsInput, deps: ListSocialPublicationsDependencies): Promise<Result<SocialPublicationPage, ListSocialPublicationsError>> {
  const page = input.page ?? 1;
  const pageSize = socialPublicationLimits.pageSize;
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger((page - 1) * pageSize)) return err({ code: "INVALID_PAGE", message: "The page must be a positive whole number." });
  const read = await deps.readPage({ offset: (page - 1) * pageSize, limit: pageSize });
  if (!read.success) return read;
  return ok({ items: read.data.items, page, pageSize, total: read.data.total, lastPage: Math.max(1, Math.ceil(read.data.total / pageSize)) });
}
