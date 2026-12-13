import { map } from "@shared/functional";
import type { Result } from "@shared/result";
import { socialPublicationLimits } from "@shared/social-publications";
import type { SocialPublicationId } from "@core/src/features/social-publications/domain/social-publication";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";

export type SocialPublicationPosition = Readonly<{ id: SocialPublicationId; startedAt: Date }>;
export type FindSocialPublicationPageDependencies = Readonly<{
  /** The rows ordered before the position in the list order (`startedAt DESC, id ASC`). */
  countBefore: (position: SocialPublicationPosition) => Promise<Result<number, PersistenceError>>;
}>;

/** The page of the list that holds a stored publication. */
export function findSocialPublicationPage(position: SocialPublicationPosition, deps: FindSocialPublicationPageDependencies): Promise<Result<number, PersistenceError>> {
  return deps.countBefore(position).then((counted) => map(counted, (count) => Math.floor(count / socialPublicationLimits.pageSize) + 1));
}
