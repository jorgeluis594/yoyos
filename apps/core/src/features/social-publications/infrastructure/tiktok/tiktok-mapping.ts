import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { GrantedAccess } from "@core/src/features/social-publications/domain/social-account-connection";
import type { NetworkVideo } from "@core/src/features/social-publications/domain/imported-video";
import type { SocialNetworkError } from "@core/src/features/social-publications/application/social-network";

/** TikTok's words stay in this folder; everything else sees `SocialNetworkError`. */
export const tiktokScopes = ["user.info.basic", "video.list"] as const;
export const videoFields = "id,create_time,duration,view_count,share_count";

const defaultRetryAfterSeconds = 60;
const maxRetryAfterSeconds = 120;

/** `Retry-After` in seconds (TikTok does not document the header), capped at 120; 60 without a usable header. */
export function retryAfterSecondsOf(header: string | null): number {
  const seconds = header !== null && /^\d+$/.test(header.trim()) ? Number(header.trim()) : 0;
  return seconds > 0 ? Math.min(seconds, maxRetryAfterSeconds) : defaultRetryAfterSeconds;
}

export type TikTokAnswer = Readonly<{ status: number; body: unknown; retryAfter: string | null }>;

const failure = (error: SocialNetworkError): SocialNetworkError => error;
const record = (value: unknown): Record<string, unknown> | null => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;

/** The raw TikTok code, whether an OAuth `error` string or the API's `error.code`; `ok` is a success. */
export function tiktokErrorCodeOf(body: unknown): string | null {
  const error = record(body)?.error;
  if (typeof error === "string") return error;
  const code = record(error)?.code;
  return typeof code === "string" && code !== "ok" ? code : null;
}

/** Maps a failed answer to a neutral error. The code decides; the status only settles unknown codes and unreadable bodies. */
export function tiktokFailureOf(answer: TikTokAnswer): SocialNetworkError {
  const code = tiktokErrorCodeOf(answer.body);
  const providerErrorCode = code === null ? {} : { providerErrorCode: code };
  const unavailable = failure({ code: "SOCIAL_NETWORK_UNAVAILABLE", message: "The social network is not available.", ...providerErrorCode });
  const invalid = failure({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "The social network answered something unexpected.", ...providerErrorCode });
  const rejected = (reason: "expired" | "revoked" | "permission_missing") => failure({ code: "ACCESS_REJECTED", message: "The social network rejected the access.", reason, ...providerErrorCode });
  if (answer.status === 429 || code === "rate_limit_exceeded") {
    return failure({ code: "SOCIAL_NETWORK_RATE_LIMITED", message: "The social network asked to slow down.", retryAfterSeconds: retryAfterSecondsOf(answer.retryAfter), ...providerErrorCode });
  }
  switch (code) {
    case "invalid_grant": return rejected("expired");
    case "access_token_invalid": return rejected("revoked");
    case "scope_not_authorized": return rejected("permission_missing");
    case "internal_error": case "server_error": case "temporarily_unavailable": return unavailable;
    case "invalid_params": case "scope_permission_missed": return invalid;
    default: return answer.status >= 500 ? unavailable : invalid;
  }
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
  refresh_token: z.string().min(1),
  open_id: z.string().min(1),
  scope: z.string(),
});

/** The token and refresh responses: the scopes are reported as returned, never assumed. */
export function grantedAccessOf(body: unknown, now: Date): Result<GrantedAccess, SocialNetworkError> {
  const parsed = tokenSchema.safeParse(body);
  if (!parsed.success) return err(failure({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "The token response did not match its schema." }));
  const { access_token, expires_in, refresh_token, open_id, scope } = parsed.data;
  return ok({
    accessToken: access_token,
    accessExpiresAt: new Date(now.getTime() + expires_in * 1000),
    refreshToken: refresh_token,
    accountId: open_id,
    scopes: scope.split(",").map((value) => value.trim()).filter((value) => value !== ""),
  });
}

const profileSchema = z.object({ data: z.object({ user: z.object({ open_id: z.string().min(1), display_name: z.string().min(1) }) }) });

export function profileOf(body: unknown): Result<Readonly<{ accountId: string; displayName: string }>, SocialNetworkError> {
  const parsed = profileSchema.safeParse(body);
  if (!parsed.success) return err(failure({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "The profile response did not match its schema." }));
  return ok({ accountId: parsed.data.data.user.open_id, displayName: parsed.data.data.user.display_name });
}

const numberOrNull = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

/** Item by item and lenient: what does not fit becomes `null` and the domain decides to skip or keep the stored value. */
export function networkVideoOf(item: unknown): NetworkVideo {
  const video = record(item) ?? {};
  const id = video.id;
  const createTime = numberOrNull(video.create_time);
  return {
    externalId: typeof id === "string" ? id : typeof id === "number" ? String(id) : "",
    publishedAt: createTime === null ? null : new Date(createTime * 1000),
    durationSeconds: numberOrNull(video.duration),
    viewCount: numberOrNull(video.view_count),
    shareCount: numberOrNull(video.share_count),
  };
}

/** TikTok does not document the answer for an account with no public videos: a missing or null `data`, `videos` or `has_more` is an empty last page. */
const pageSchema = z.object({ data: z.object({ videos: z.array(z.unknown()).nullish(), cursor: z.number().nullish(), has_more: z.boolean().nullish() }).nullish() });

export function videoPageOf(body: unknown): Result<Readonly<{ videos: readonly NetworkVideo[]; cursor: number | null; hasMore: boolean }>, SocialNetworkError> {
  const parsed = pageSchema.safeParse(body);
  if (!parsed.success) return err(failure({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "The video list did not match its schema." }));
  const data = parsed.data.data;
  const cursor = data?.cursor ?? null;
  const hasMore = data?.has_more ?? false;
  if (hasMore && cursor === null) return err(failure({ code: "SOCIAL_NETWORK_INVALID_RESPONSE", message: "The video list has more pages but no cursor." }));
  return ok({ videos: (data?.videos ?? []).map(networkVideoOf), cursor, hasMore });
}
