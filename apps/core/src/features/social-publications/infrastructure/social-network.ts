import { err } from "@shared/functional";
import { readTikTokEnv } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-env";
import { createTikTokSocialNetwork } from "@core/src/features/social-publications/infrastructure/tiktok/tiktok-social-network";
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

/** The TikTok adapter when both its client key and secret are set; otherwise the unconfigured implementation. */
export function configuredSocialNetwork(env: Record<string, string | undefined> = process.env): SocialNetwork {
  const tiktok = readTikTokEnv(env);
  if (tiktok.clientKey === null || tiktok.clientSecret === null) return unconfiguredSocialNetwork;
  return createTikTokSocialNetwork({ ...tiktok, clientKey: tiktok.clientKey, clientSecret: tiktok.clientSecret });
}
