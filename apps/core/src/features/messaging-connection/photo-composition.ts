import { fetchProviderPhoto } from "@core/src/features/messaging-connection/application/fetch-provider-photo";
import { openAccess } from "@core/src/features/messaging-connection/infrastructure/access-seal";
import { messagingConnectionEnv } from "@core/src/features/messaging-connection/infrastructure/messaging-connection-env";
import * as repository from "@core/src/features/messaging-connection/infrastructure/messaging-connection-repository";
import { readMetaEnv } from "@core/src/features/messaging-connection/infrastructure/meta/meta-env";
import { createMetaAccessOperations } from "@core/src/features/messaging-connection/infrastructure/meta/meta-messaging-provider";

// Apart from ./composition: the event handlers import this, and the whole application reaches them.
function configuredFetchPhoto() {
  const { tokenKey } = messagingConnectionEnv;
  return fetchProviderPhoto({
    fetchPhoto: createMetaAccessOperations(readMetaEnv(process.env)).fetchPhoto,
    findConnectedAccess: repository.findConnectedAccess,
    openAccess: (sealed) => openAccess(sealed, tokenKey),
  });
}
let configured: ReturnType<typeof configuredFetchPhoto> | undefined;

/** In the company's context. The provider settings are read at the first photo; ./composition already checks them at startup. */
export const fetchPhoto: ReturnType<typeof configuredFetchPhoto> = (...args) => (configured ??= configuredFetchPhoto())(...args);
