import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ConnectRequest } from "@core/src/features/social-publications/domain/social-account-connection";
import type { ConnectionAccess } from "@core/src/features/social-publications/application/connection-access";
import type { SocialNetworkError } from "@core/src/features/social-publications/application/social-network";

export type StartSocialAccountConnectionInput = Readonly<{ channel: string; locale: string }>;
export type StartedConnection = Readonly<{ redirectTo: URL; requestCookie: string }>;
type TokenSealUnavailable = Readonly<{ code: "TOKEN_SEAL_UNAVAILABLE"; message: string }>;
export type StartSocialAccountConnectionError =
  | Readonly<{ code: "CHANNEL_NOT_SUPPORTED" | "INVALID_LOCALE"; message: string }>
  | SocialNetworkError
  | TokenSealUnavailable;

export type StartSocialAccountConnectionDependencies = Readonly<{
  newState: () => string;
  clock: () => Date;
  requestSeconds: number;
  isLocale: (value: string) => boolean;
  sealRequest: (request: ConnectRequest) => Result<string, TokenSealUnavailable>;
  authorizationUrl: (state: string) => Result<URL, SocialNetworkError>;
}>;

/** Prepares the owner's trip to the network's authorize screen: a sealed request for the cookie and the URL. It reads and writes nothing. */
export function startSocialAccountConnection(
  input: StartSocialAccountConnectionInput,
  access: ConnectionAccess,
  deps: StartSocialAccountConnectionDependencies,
): Result<StartedConnection, StartSocialAccountConnectionError> {
  if (input.channel !== "tiktok") return err({ code: "CHANNEL_NOT_SUPPORTED", message: "Only TikTok can be connected." });
  if (!deps.isLocale(input.locale)) return err({ code: "INVALID_LOCALE", message: "The locale is not supported." });
  const state = deps.newState();
  const request: ConnectRequest = { state, companyId: access.companyId, userId: access.userId, locale: input.locale, expiresAt: new Date(deps.clock().getTime() + deps.requestSeconds * 1000) };
  const sealed = deps.sealRequest(request);
  if (!sealed.success) return sealed;
  const url = deps.authorizationUrl(state);
  if (!url.success) return url;
  return ok({ redirectTo: url.data, requestCookie: sealed.data });
}
