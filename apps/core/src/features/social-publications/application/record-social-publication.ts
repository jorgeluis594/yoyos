import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import { buildSocialPublication, type SocialPublication, type SocialPublicationFields, type SocialPublicationId, type SocialPublicationRuleError } from "@core/src/features/social-publications/domain/social-publication";
import type { PersistenceError } from "@core/src/features/social-publications/application/errors";

export type SocialPublicationAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type RecordSocialPublicationInput = SocialPublicationFields & Readonly<{ id: string }>;
type KeyViolation = Readonly<{ code: "ID_CONFLICT" | "PRODUCT_NOT_FOUND"; message: string }>;
export type RecordSocialPublicationError =
  | SocialPublicationRuleError
  | Readonly<{ code: "SOCIAL_PUBLICATION_ALREADY_EXISTS"; message: string; publicationId: SocialPublicationId }>
  | KeyViolation
  | PersistenceError;
export type RecordSocialPublicationDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, RecordSocialPublicationError>>) => Promise<Result<T, RecordSocialPublicationError>>;
  /** Whether the id is stored for the company; another company's row is invisible under RLS and reads as false. */
  publicationExists: (id: SocialPublicationId) => Promise<Result<boolean, PersistenceError>>;
  /** Fails with ID_CONFLICT on a primary-key violation (a concurrent insert of the same id, or another company's row) and with PRODUCT_NOT_FOUND on the product key. */
  insertPublication: (publication: SocialPublication) => Promise<Result<null, PersistenceError | KeyViolation>>;
  clock: () => Date;
  timeZone: string;
}>;

const alreadyExists = (publicationId: SocialPublicationId): RecordSocialPublicationError =>
  ({ code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", message: "The publication is already recorded.", publicationId });

/** The same id never stores twice: a repeat answers already exists, and a race on the id is told apart from another company's id by a second read. */
export async function recordSocialPublication(
  input: RecordSocialPublicationInput, access: SocialPublicationAccess, deps: RecordSocialPublicationDependencies,
): Promise<Result<SocialPublication, RecordSocialPublicationError>> {
  const built = buildSocialPublication(input, { id: input.id, companyId: access.companyId, now: deps.clock(), timeZone: deps.timeZone });
  if (!built.success) return built;
  const publication = built.data;
  const saved = await deps.transaction(access.companyId, () => saveInTransaction(publication, deps));
  if (saved.success) return ok(publication);
  if (saved.error.code !== "ID_CONFLICT") return saved;
  // A concurrent create with the same id may have committed first; ours rolled back.
  const stored = await deps.transaction(access.companyId, () => deps.publicationExists(publication.id));
  if (!stored.success) return stored;
  return err(stored.data ? alreadyExists(publication.id) : saved.error);
}

async function saveInTransaction(publication: SocialPublication, deps: RecordSocialPublicationDependencies): Promise<Result<null, RecordSocialPublicationError>> {
  const exists = await deps.publicationExists(publication.id);
  if (!exists.success) return exists;
  if (exists.data) return err(alreadyExists(publication.id));
  return deps.insertPublication(publication);
}
