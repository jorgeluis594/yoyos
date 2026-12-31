import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { openToken, sealToken, type PlainToken, type SealedToken } from "@core/src/shared/infrastructure/token-seal";
import type { GrantedAccess, SealedAccess } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { TokenSealUnavailable } from "@core/src/features/messaging-connection/application/errors";

/** The access as sealed bytes for the `access` column. Never logged. */
export function sealAccess(access: GrantedAccess, key: Uint8Array | null): Result<SealedAccess, TokenSealUnavailable> {
  if (key === null) return err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The messaging access key is not configured." });
  const json = JSON.stringify({ accessToken: access.accessToken, accessExpiresAt: access.accessExpiresAt?.toISOString() ?? null });
  const sealed = sealToken(json as PlainToken, key);
  return sealed.success ? ok(sealed.data as unknown as SealedAccess) : sealed;
}

const accessSchema = z.object({ accessToken: z.string().min(1), accessExpiresAt: z.iso.datetime().nullable() });
const unreadable = () => err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The messaging access cannot be opened." } as const);

/** Opens what `sealAccess` wrote. A missing or different key and unreadable bytes are the same failure. */
export function openAccess(sealed: SealedAccess, key: Uint8Array | null): Result<GrantedAccess, TokenSealUnavailable> {
  if (key === null) return err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "The messaging access key is not configured." });
  const opened = openToken(sealed as unknown as SealedToken, key);
  if (!opened.success) return unreadable();
  let json: unknown;
  try { json = JSON.parse(opened.data); } catch { return unreadable(); }
  const parsed = accessSchema.safeParse(json);
  if (!parsed.success) return unreadable();
  const { accessToken, accessExpiresAt } = parsed.data;
  return ok({ accessToken, accessExpiresAt: accessExpiresAt === null ? null : new Date(accessExpiresAt) });
}
