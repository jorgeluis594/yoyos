import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { parsePhoneNumber, type GrantedAccess, type PhoneNumber, type ProviderNumber } from "@core/src/features/messaging-connection/domain/messaging-connection";
import type { MessagingProviderError } from "@core/src/features/messaging-connection/application/messaging-provider";

/** The shapes of Meta's Graph API answers, and nothing else of them. */
const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().int().min(0).optional() });
const numberSchema = z.object({ display_phone_number: z.string(), is_on_biz_app: z.boolean() });
const numberPageSchema = z.object({
  data: z.array(z.object({ id: z.string() })),
  paging: z.object({ cursors: z.object({ after: z.string().min(1) }).optional(), next: z.string().optional() }).optional(),
});
const mediaSchema = z.object({ url: z.url(), mime_type: z.string().min(1) });
const syncSchema = z.object({ request_id: z.string().min(1) });
const subscriptionSchema = z.object({ success: z.literal(true) });
const errorSchema = z.object({ error: z.object({ code: z.number(), error_subcode: z.number().optional(), is_transient: z.boolean().optional() }) });

export const invalidAnswer = (): MessagingProviderError => ({ code: "PROVIDER_INVALID_RESPONSE", message: "The provider's answer cannot be read." });

function read<T extends z.ZodType>(schema: T, body: unknown): Result<z.output<T>, MessagingProviderError> {
  const parsed = schema.safeParse(body);
  return parsed.success ? ok(parsed.data) : err(invalidAnswer());
}

/** A non-2xx answer. A server error, a rate limit or a transient one can be tried again; any other is a rejection. */
export function failureOf(status: number, body: unknown): MessagingProviderError {
  const parsed = errorSchema.safeParse(body);
  const error = parsed.success ? parsed.data.error : null;
  const providerErrorCode = error === null ? `http_${status}` : [error.code, error.error_subcode].filter((part) => part !== undefined).join("/");
  return status >= 500 || status === 429 || error?.is_transient === true
    ? { code: "PROVIDER_UNAVAILABLE", message: "The provider is not available.", providerErrorCode }
    : { code: "PROVIDER_REJECTED", message: "The provider rejected the request.", providerErrorCode };
}

/** Meta's code for contacts or history it was already asked for, its limit of once each. It can come as the code or the subcode, with any status. */
export const isAlreadyRequested = ({ providerErrorCode }: MessagingProviderError): boolean => providerErrorCode?.split("/").includes("2593107") ?? false;

/** `expires_in` missing or 0 means the access does not expire. */
export function grantedAccessOf(body: unknown, now: Date): Result<GrantedAccess, MessagingProviderError> {
  const token = read(tokenSchema, body);
  if (!token.success) return token;
  const seconds = token.data.expires_in ?? 0;
  return ok({ accessToken: token.data.access_token, accessExpiresAt: seconds === 0 ? null : new Date(now.getTime() + seconds * 1000) });
}

/** Meta writes the number with or without `+`, and with spaces, hyphens, dots or parentheses. */
export function phoneNumberOf(display: string): Result<PhoneNumber, MessagingProviderError> {
  if (!/^\+?[\d ().-]+$/.test(display)) return err(invalidAnswer());
  const parsed = parsePhoneNumber(`+${display.replace(/\D/g, "")}`);
  return parsed.success ? parsed : err(invalidAnswer());
}

export function providerNumberOf(body: unknown): Result<ProviderNumber, MessagingProviderError> {
  const number = read(numberSchema, body);
  if (!number.success) return number;
  const phoneNumber = phoneNumberOf(number.data.display_phone_number);
  return phoneNumber.success ? ok({ phoneNumber: phoneNumber.data, usedInBusinessApp: number.data.is_on_biz_app }) : phoneNumber;
}

/** One page of an account's numbers: its ids, and the cursor of the next page or `null` on the last one. */
export function numberPageOf(body: unknown): Result<Readonly<{ ids: readonly string[]; after: string | null }>, MessagingProviderError> {
  const page = read(numberPageSchema, body);
  if (!page.success) return page;
  const { data, paging } = page.data;
  const after = paging?.next === undefined ? null : paging.cursors?.after;
  return after === undefined ? err(invalidAnswer()) : ok({ ids: data.map(({ id }) => id), after });
}

export function subscriptionOf(body: unknown): Result<null, MessagingProviderError> {
  const answer = read(subscriptionSchema, body);
  return answer.success ? ok(null) : answer;
}

/** Where a photo is downloaded from. The address lasts a few minutes. */
export function mediaOf(body: unknown): Result<Readonly<{ url: string; mimeType: string }>, MessagingProviderError> {
  const media = read(mediaSchema, body);
  return media.success ? ok({ url: media.data.url, mimeType: media.data.mime_type }) : media;
}

export function syncRequestedOf(body: unknown): Result<null, MessagingProviderError> {
  const answer = read(syncSchema, body);
  return answer.success ? ok(null) : answer;
}
