import type { FetchPhoto } from "@core/src/features/chats/application/fetch-photo";
import { fetchProviderPhoto } from "@core/src/features/messaging-connection/application/fetch-provider-photo";
import { openAccess } from "@core/src/features/messaging-connection/infrastructure/access-seal";
import { messagingConnectionEnv } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-env";
import * as repository from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { readMetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { createMetaAccessOperations } from "@core/src/features/messaging-connection/infrastructure/meta/meta-messaging-provider";

// Apart from ./composition: the event handlers import this, and the whole application reaches them.
function configured(kind: "fetchPhoto" | "fetchAudio"): FetchPhoto {
  const { tokenKey } = messagingConnectionEnv;
  return fetchProviderPhoto({
    fetchMedia: createMetaAccessOperations(readMetaEnv(process.env))[kind],
    findConnectedAccess: repository.findConnectedAccess,
    openAccess: (sealed) => openAccess(sealed, tokenKey),
  });
}

/** In the company's context. The provider settings are read at the first file; ./composition already checks them at startup. */
function whenUsed(kind: "fetchPhoto" | "fetchAudio"): FetchPhoto {
  let fetchMedia: FetchPhoto | undefined;
  return (...args) => (fetchMedia ??= configured(kind))(...args);
}
export const fetchPhoto = whenUsed("fetchPhoto");
export const fetchAudio = whenUsed("fetchAudio");
