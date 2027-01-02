import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { FetchPhoto } from "@core/src/features/chats/application/fetch-photo";
import type { GrantedAccess, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { PersistenceError, TokenSealUnavailable } from "@core/src/features/messaging-connection/application/errors";
import type { MessagingMedia } from "@core/src/features/messaging-connection/application/messaging-provider";

export type FetchProviderPhotoDependencies = Readonly<{
  /** The provider's operation for the kind of file. */
  fetchMedia: MessagingMedia["fetchPhoto"];
  findConnectedAccess: () => Promise<Result<SealedAccess | null, PersistenceError>>;
  openAccess: (sealed: SealedAccess) => Result<GrantedAccess, TokenSealUnavailable>;
}>;

/** Brings a photo or an audio with the access of the company in context. The caller logs the failure. */
export const fetchProviderPhoto = (deps: FetchProviderPhotoDependencies): FetchPhoto => async (mediaId, signal) => {
  const sealed = await deps.findConnectedAccess();
  if (!sealed.success) return err({ code: "PERSISTENCE_UNAVAILABLE", message: sealed.error.message });
  if (sealed.data === null) return err({ code: "CONNECTION_ENDED", message: "The business is no longer connected." });
  const opened = deps.openAccess(sealed.data);
  if (!opened.success) return opened;
  return deps.fetchMedia({ mediaId, accessToken: opened.data.accessToken, signal });
};
