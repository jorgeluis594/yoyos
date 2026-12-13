import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parseSocialPublicationId, type SocialPublicationDetail, type SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";
import type { PersistenceError, StoredDataError } from "@core/src/features/social-publications/application/errors";

export type GetSocialPublicationError = PersistenceError | StoredDataError;
export type GetSocialPublicationDependencies = Readonly<{
  readPublication: (id: SocialPublicationId) => Promise<Result<SocialPublicationDetail | null, GetSocialPublicationError>>;
}>;

/** An invalid, absent, deleted or other company's id all answer `null`. */
export async function getSocialPublication(input: Readonly<{ id: string }>, deps: GetSocialPublicationDependencies): Promise<Result<SocialPublicationDetail | null, GetSocialPublicationError>> {
  const id = parseSocialPublicationId(input.id);
  return id.success ? deps.readPublication(id.data) : ok(null);
}
