import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { sealToken, type PlainToken } from "@core/src/shared/infrastructure/token-seal";
import type { GrantedAccess, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { TokenSealUnavailable } from "@core/src/features/messaging-connection/application/errors";

/** The access as sealed bytes for the `access` column. This version only writes it. */
export function sealAccess(access: GrantedAccess, key: Uint8Array | null): Result<SealedAccess, TokenSealUnavailable> {
  if (key === null) return err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The messaging access key is not configured." });
  const json = JSON.stringify({ accessToken: access.accessToken, accessExpiresAt: access.accessExpiresAt?.toISOString() ?? null });
  const sealed = sealToken(json as PlainToken, key);
  return sealed.success ? ok(sealed.data as unknown as SealedAccess) : sealed;
}
