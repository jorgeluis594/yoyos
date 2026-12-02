import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { buildSocialPublicationChange, type SocialPublicationChange, type SocialPublicationFields, type SocialPublicationRuleError } from "@core/src/features/social-publications/domain/social-publication";
import type { NotFound, PersistenceError, ProductNotFound } from "@core/src/features/social-publications/application/errors";
import type { SocialPublicationAccess } from "@core/src/features/social-publications/application/record-social-publication";

export type EditSocialPublicationInput = SocialPublicationFields & Readonly<{ id: string }>;
export type EditSocialPublicationError = SocialPublicationRuleError | NotFound | ProductNotFound | PersistenceError;
export type EditSocialPublicationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, EditSocialPublicationError>>) => Promise<Result<T, EditSocialPublicationError>>;
  /** Replaces every editable field and the product set; answers not found when no row of the company has the id. */
  replacePublication: (change: SocialPublicationChange) => Promise<Result<null, NotFound | PersistenceError | ProductNotFound>>;
  clock: () => Date;
  timeZone: string;
}>;

/** Full replacement: a null metric or duration clears it. Last save wins. */
export async function editSocialPublication(
  input: EditSocialPublicationInput, access: SocialPublicationAccess, deps: EditSocialPublicationDependencies,
): Promise<Result<null, EditSocialPublicationError>> {
  const change = buildSocialPublicationChange(input, { id: input.id, now: deps.clock(), timeZone: deps.timeZone });
  if (!change.success) return err(change.error);
  return deps.transaction(access.companyId, () => deps.replacePublication(change.data));
}
