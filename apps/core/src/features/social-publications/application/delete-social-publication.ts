import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { parseSocialPublicationId, type SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";
import type { NotFound, PersistenceError } from "@core/src/features/social-publications/application/errors";
import type { SocialPublicationAccess } from "@core/src/features/social-publications/application/record-social-publication";

export type DeleteSocialPublicationInput = Readonly<{ id: string }>;
export type DeleteSocialPublicationError = NotFound | PersistenceError;
export type DeleteSocialPublicationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, DeleteSocialPublicationError>>) => Promise<Result<T, DeleteSocialPublicationError>>;
  deletePublication: (id: SocialPublicationId) => Promise<Result<"deleted" | "missing", PersistenceError>>;
}>;

const notFound: NotFound = { code: "SOCIAL_PUBLICATION_NOT_FOUND", message: "The publication does not exist." };

/** An invalid id and an id already deleted both answer not found. */
export async function deleteSocialPublication(
  input: DeleteSocialPublicationInput, access: SocialPublicationAccess, deps: DeleteSocialPublicationDependencies,
): Promise<Result<null, DeleteSocialPublicationError>> {
  const id = parseSocialPublicationId(input.id);
  if (!id.success) return err(notFound);
  return deps.transaction(access.companyId, async () => {
    const deleted = await deps.deletePublication(id.data);
    if (!deleted.success) return deleted;
    return deleted.data === "deleted" ? ok(null) : err(notFound);
  });
}
