import { err } from "@shared/functional";
import type { SocialNetwork, SocialNetworkError } from "@core/src/features/social-publications/application/social-network";

const unconfigured: SocialNetworkError = { code: "SOCIAL_NETWORK_UNCONFIGURED", message: "The social network is not configured." };
const unconfiguredAnswer = () => err(unconfigured);

/** The implementation without credentials: every operation answers `SOCIAL_NETWORK_UNCONFIGURED`. */
export const unconfiguredSocialNetwork: SocialNetwork = {
  authorizationUrl: unconfiguredAnswer,
  exchangeCode: async () => unconfiguredAnswer(),
  refreshAccess: async () => unconfiguredAnswer(),
  readProfile: async () => unconfiguredAnswer(),
  listVideos: async () => unconfiguredAnswer(),
  revokeAccess: async () => unconfiguredAnswer(),
};

/** T0: always unconfigured. The TikTok adapter is selected here once its variables are set. */
export function configuredSocialNetwork(env: Record<string, string | undefined> = process.env): SocialNetwork {
  void env; // read by the TikTok adapter selection in T1
  return unconfiguredSocialNetwork;
}
