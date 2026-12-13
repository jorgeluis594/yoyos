import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import { openToken, sealToken, type PlainToken, type SealedToken, type TokenSealUnavailable, type TokenUnreadable } from "@core/src/shared/infrastructure/token-seal";
import type { ConnectRequest, SealedAccess, StoredAccess } from "@core/src/features/social-publications/domain/social-account-connection";

export type { TokenSealUnavailable };
export type AccessUnreadable = TokenUnreadable;
export type RequestUnreadable = Readonly<{ code: "REQUEST_UNREADABLE"; message: string }>;

const storedAccessSchema = z.strictObject({
  accessToken: z.string().min(1),
  accessExpiresAt: z.iso.datetime().transform((value) => new Date(value)),
  refreshToken: z.string().min(1),
});
const connectRequestSchema = z.strictObject({
  state: z.string().min(1),
  companyId: z.uuid(),
  userId: z.string().min(1),
  locale: z.string().min(1),
  expiresAt: z.iso.datetime().transform((value) => new Date(value)),
});

/** The access as sealed bytes for the `access` column. */
export function sealStoredAccess(access: StoredAccess, key: Uint8Array): Result<SealedAccess, TokenSealUnavailable> {
  const json = JSON.stringify({ accessToken: access.accessToken, accessExpiresAt: access.accessExpiresAt.toISOString(), refreshToken: access.refreshToken });
  const sealed = sealToken(json as PlainToken, key);
  return sealed.success ? ok(sealed.data as unknown as SealedAccess) : sealed;
}

/** Unreadable covers a rotated key, corrupted bytes and content that does not match the strict schema. */
export function openStoredAccess(sealed: SealedAccess, key: Uint8Array): Result<StoredAccess, AccessUnreadable> {
  const opened = openToken(sealed as unknown as SealedToken, key);
  if (!opened.success) return opened;
  const parsed = parseJson(opened.data, storedAccessSchema);
  return parsed === null ? err({ code: "TOKEN_UNREADABLE", message: "The saved access cannot be read" }) : ok(parsed);
}

/** The cookie value: the sealed request in base64url. */
export function sealConnectRequest(request: ConnectRequest, key: Uint8Array): Result<string, TokenSealUnavailable> {
  const json = JSON.stringify({ ...request, expiresAt: request.expiresAt.toISOString() });
  const sealed = sealToken(json as PlainToken, key);
  return sealed.success ? ok(Buffer.from(sealed.data).toString("base64url")) : sealed;
}

export function openConnectRequest(cookie: string, key: Uint8Array): Result<ConnectRequest, RequestUnreadable> {
  const unreadable = err({ code: "REQUEST_UNREADABLE", message: "The connect request cannot be read" } as const);
  if (!/^[A-Za-z0-9_-]+$/.test(cookie)) return unreadable;
  const opened = openToken(new Uint8Array(Buffer.from(cookie, "base64url")) as SealedToken, key);
  if (!opened.success) return unreadable;
  const parsed = parseJson(opened.data, connectRequestSchema);
  return parsed === null ? unreadable : ok({ ...parsed, companyId: parsed.companyId as CompanyId });
}

function parseJson<T extends z.ZodType>(text: string, schema: T): z.output<T> | null {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
