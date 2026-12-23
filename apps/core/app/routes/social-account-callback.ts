import { redirect, type LoaderFunctionArgs } from "react-router";
import type { CompanyId } from "@shared/identity";
import { z } from "zod";
import { resolveCurrentAccess } from "@core/src/shared/infrastructure/current-user";
import { bindCompanyToRequest, log } from "@core/src/shared/infrastructure/logger";
import { requireCompany } from "@core/src/features/users";
import { socialAccounts } from "@core/src/features/social-publications/composition";
import { companyPath } from "@core/app/locale";
import { clearedConnectRequestCookie, readConnectRequestCookie } from "@core/app/social-connect-cookie";

/** The party's callback query. Unknown parameters (`scopes`, `error_description`) are ignored. */
const callbackQuerySchema = z.object({ state: z.string().min(1).nullable(), code: z.string().min(1).nullable(), error: z.string().min(1).nullable() });

type ReturnResult = "connected" | "cancelled" | "permission_missing" | "expired" | "failed";
const resultOf = (code: string): ReturnResult =>
  code === "CONNECT_REQUEST_EXPIRED" ? "expired" : code === "CONNECTION_CANCELLED" ? "cancelled" : code === "VIDEOS_PERMISSION_MISSING" ? "permission_missing" : "failed";

/**
 * `GET /tiktok/callback`, registered outside both private layouts because the party only accepts the registered path: inside a private layout the middleware
 * would redirect it to a localized copy. It resolves the session itself and mirrors every outcome of that middleware, finishes the connection and always
 * redirects to the panel in the language the owner started from, clearing the request cookie. Nothing is stored unless the connection completes.
 */
export async function loader({ request }: LoaderFunctionArgs) {
  const session = await resolveCurrentAccess(request.headers);
  if (!session.success) {
    if (session.error.code === "UNAUTHENTICATED") throw redirect("/login");
    throw new Response("Service unavailable", { status: session.error.code === "PERSISTENCE_UNAVAILABLE" || session.error.code === "AUTH_SERVICE_UNAVAILABLE" ? 503 : 500 });
  }
  const ready = requireCompany(session.data);
  if (!ready.success) {
    // Nothing is connected for a person without access, and the request cannot be resumed.
    if (ready.error.code === "ACCESS_DEACTIVATED") throw redirect("/access-deactivated", { headers: { "Set-Cookie": clearedConnectRequestCookie() } });
    throw redirect(ready.error.code === "EMAIL_VERIFICATION_REQUIRED" ? "/check-email" : "/register");
  }
  const { company, user } = ready.data;
  bindCompanyToRequest(company.id);
  // Nothing is connected without the permission; the publications page says why.
  if (!ready.data.permissions.includes("publications.manage")) {
    log.info({ event: "access_refused", companyId: company.id, userId: user.id, permission: "publications.manage" }, "access_refused");
    throw redirect(companyPath("/", company.country, "/social-publications"), { headers: { "Set-Cookie": clearedConnectRequestCookie() } });
  }

  const params = new URL(request.url).searchParams;
  const query = callbackQuerySchema.parse({ state: params.get("state") || null, code: params.get("code") || null, error: params.get("error") || null });
  // A thrown error is a bug or a refused write: the owner still returns to the panel, the cookie is still cleared and nothing is claimed as connected.
  const completeInput = { requestCookie: readConnectRequestCookie(request.headers.get("cookie")), ...query };
  const completion = await (async () => {
    try { return await socialAccounts.complete(completeInput, { companyId: company.id as CompanyId, userId: user.id }); }
    catch (cause) {
      log.error({ event: "social_account_connect_failed", companyId: company.id, userId: user.id, channel: "tiktok", stage: "complete", errorCode: "UNEXPECTED", err: cause }, "social_account_connect_failed");
      return { outcome: { success: false, error: { code: "UNEXPECTED", message: "The connection could not be completed." } }, locale: null } as const;
    }
  })();
  const result: ReturnResult = completion.outcome.success ? "connected" : resultOf(completion.outcome.error.code ?? "");
  const home = completion.locale === null ? companyPath("/", company.country, "") : `/${completion.locale}`;
  return redirect(`${home}/social-publications?connection=${result}`, { headers: { "Set-Cookie": clearedConnectRequestCookie() } });
}
