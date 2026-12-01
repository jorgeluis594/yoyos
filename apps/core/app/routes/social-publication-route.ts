import { data, redirect, type LoaderFunctionArgs } from "react-router";
import { salesTimeZone } from "@shared/orders-date";
import { instantToWallTime } from "@shared/store-time";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import type { SocialPublicationActionError } from "@core/src/features/social-publications/presentation/social-publication-outcome";
import { log } from "@core/src/shared/infrastructure/logger";
import { socialPublications } from "@core/src/features/social-publications/composition";
import type { SocialPublicationAccess } from "@core/src/features/social-publications/application/record-social-publication";
import type { SocialPublicationDetail, SocialPublicationSummary } from "@core/src/features/social-publications/domain/social-publication";
import {
  socialPublicationActionErrorSchema, socialPublicationDetailSchema, socialPublicationListItemSchema,
  type SocialPublicationDetailWire, type SocialPublicationListItemWire,
} from "@core/src/features/social-publications/presentation/schemas";

export const listNotices = ["created", "saved", "deleted", "already-deleted"] as const;
export type ListNotice = (typeof listNotices)[number];

export function accessOf(context: LoaderFunctionArgs["context"]): SocialPublicationAccess {
  const { company, user } = context.get(privateUserContext);
  return { companyId: company.id, userId: user.id };
}

export const basePathOf = (context: LoaderFunctionArgs["context"], request: Request) =>
  companyPath(new URL(request.url).pathname, context.get(privateUserContext).company.country, "/social-publications");

/** The page the seller asked for: `undefined` when the query has none or has an invalid one (the list then opens without a page). */
export function pageParam(url: URL): number | undefined {
  const raw = url.searchParams.get("page");
  const page = raw !== null && /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN;
  return Number.isSafeInteger(page) ? page : undefined;
}

/** `base` or `base?page=2&notice=saved`; page 1 is the list without a page. */
export function listPath(base: string, page?: number, notice?: ListNotice): string {
  const query = new URLSearchParams({ ...(page !== undefined && page > 1 ? { page: String(page) } : {}), ...(notice ? { notice } : {}) }).toString();
  return query ? `${base}?${query}` : base;
}

export const redirectTo = (url: string) => redirect(url);

export function answerOf(error: Readonly<{ code: string; issue?: string; field?: string; publicationId?: string }>): SocialPublicationActionError {
  return socialPublicationActionErrorSchema.parse({
    code: error.code,
    ...(error.issue === undefined ? {} : { issue: error.issue }),
    ...(error.field === undefined ? {} : { field: error.field }),
    ...(error.publicationId === undefined ? {} : { publicationId: error.publicationId }),
  });
}

export const invalidAnswer = (): SocialPublicationActionError => answerOf({ code: "INVALID_SOCIAL_PUBLICATION" });

/** The posted `publication` field as JSON; `undefined` when it is missing or is not JSON. */
export function publicationField(form: FormData): unknown {
  try { return JSON.parse(String(form.get("publication"))); } catch { return undefined; }
}

/** A request that never reached the server, or got a gateway failure, answers as data so the form can say which; other answers (redirects, 4xx) are the router's. */
export async function clientActionOf<Answer>(serverAction: () => Promise<Answer>) {
  try { return await serverAction(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    return data({ lost }, { status: lostResponseStatus });
  }
}

/** The loaders own `social_publication_read_failed`; the stored-data parser already logged its own failure. */
export function logReadFailed(access: SocialPublicationAccess, operation: "list" | "get" | "page_of", errorCode: string, cause?: unknown) {
  log.error({ event: "social_publication_read_failed", companyId: access.companyId, operation, errorCode, err: cause }, "social_publication_read_failed");
}

const wallOf = (startedAt: Date) => instantToWallTime(startedAt, salesTimeZone);

function baseOf(item: SocialPublicationSummary | SocialPublicationDetail) {
  const wall = wallOf(item.startedAt);
  return {
    id: item.id, channel: item.format.channel, contentType: item.format.contentType, startedAt: item.startedAt.toISOString(), startedOn: wall.day, startedTime: wall.time,
    durationMinutes: item.format.contentType === "live" ? item.format.durationMinutes : null,
    viewCount: item.metrics.viewCount, saveCount: item.metrics.saveCount, shareCount: item.metrics.shareCount,
  };
}

export const toListItem = (summary: SocialPublicationSummary): SocialPublicationListItemWire =>
  socialPublicationListItemSchema.parse({ ...baseOf(summary), shownProducts: { count: summary.shownProducts.count, firstNames: [...summary.shownProducts.firstNames] } });

export const toDetail = (detail: SocialPublicationDetail): SocialPublicationDetailWire =>
  socialPublicationDetailSchema.parse({ ...baseOf(detail), products: detail.products.map(({ id, name }) => ({ id, name })), createdAt: detail.createdAt.toISOString(), updatedAt: detail.updatedAt.toISOString() });

/** The list page of a stored publication; a failure to place it never undoes the save, so the list opens on page 1. */
export async function pageOfSaved(position: Parameters<typeof socialPublications.pageOf>[0], access: SocialPublicationAccess): Promise<number> {
  try {
    const page = await socialPublications.pageOf(position, access);
    if (page.success) return page.data;
    logReadFailed(access, "page_of", page.error.code, page.error.cause);
  } catch (cause) {
    logReadFailed(access, "page_of", "UNEXPECTED", cause);
  }
  return 1;
}
