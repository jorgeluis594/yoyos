import { data, redirect, useFetcher, useLoaderData, useLocation, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { z } from "zod";
import { accountDeletionErrorStatus, deleteAccountRequestSchema } from "@shared/contracts/account-deletion";
import type { CompanyId, UserId } from "@shared/identity";
import { isLocale, localizedPath } from "@core/app/locale";
import { withOrigin } from "@core/app/auth-origin";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { auth } from "@core/src/shared/infrastructure/auth";
import { resolveCurrentAccess } from "@core/src/shared/infrastructure/current-user";
import { accountDeletion } from "@core/src/features/account-deletion/composition";
import type { DeleteAccountError } from "@core/src/features/account-deletion/application/delete-account";
import { DeleteAccountScreen, type DeletionAnswer, type DeletionPage } from "@core/src/features/account-deletion/presentation/delete-account-screen";

/** The page confirms something that cannot be undone: it must not be framed, and it names an account, so it is never cached. */
export function headers() {
  return new Headers({ "Content-Security-Policy": "frame-ancestors 'none'", "X-Frame-Options": "DENY", "Cache-Control": "no-store" });
}

const localePrefix = (request: Request) => {
  const segment = new URL(request.url).pathname.split("/")[1];
  return isLocale(segment) ? `/${segment}` : "";
};

const unverified = (request: Request) => redirect(`${localePrefix(request)}${withOrigin("/check-email", "account-deletion")}`);

/** Optional: without it the page shows only the privacy email. */
const whatsappNumber = () => process.env.PRIVACY_WHATSAPP_NUMBER?.trim() || null;

export async function loader({ request }: LoaderFunctionArgs): Promise<DeletionPage> {
  const signedOut = { state: "signed_out", whatsapp: whatsappNumber() } as const;
  const access = await resolveCurrentAccess(request.headers);
  if (!access.success) return access.error.code === "UNAUTHENTICATED" ? signedOut : { state: "unavailable" };
  if (access.data.status === "verification_required") throw unverified(request);
  // Any other person, with or without a business and deactivated included, may delete their account.
  const userId = access.data.user.id as UserId;
  const preview = await accountDeletion.preview({ userId });
  if (!preview.success) return preview.error.code === "ACCOUNT_NOT_FOUND" ? signedOut : { state: "unavailable" };
  return { state: "ready", userId, preview: preview.data, whatsapp: whatsappNumber() };
}

const intentSchema = z.enum(["delete", "switch_account"]);

function refusal(code: Exclude<DeleteAccountError["code"], "ACCOUNT_NOT_FOUND">) {
  switch (code) {
    case "PASSWORD_INCORRECT": return data<DeletionAnswer>({ error: "password" }, { status: accountDeletionErrorStatus.PASSWORD_INCORRECT });
    case "TOO_MANY_ATTEMPTS": return data<DeletionAnswer>({ error: "too_many" }, { status: accountDeletionErrorStatus.RATE_LIMITED });
    case "DELETION_SCOPE_CHANGED": return data<DeletionAnswer>({ error: "changed" }, { status: accountDeletionErrorStatus.DELETION_SCOPE_CHANGED });
    // The transaction may have committed before the database stopped answering.
    case "PERSISTENCE_UNAVAILABLE": return data<DeletionAnswer>({ error: "in_doubt" }, { status: accountDeletionErrorStatus.SERVICE_UNAVAILABLE });
  }
}

/** Signing out also expires the browser's session cookie, whether or not the session still exists. */
const signOut = async (request: Request) => (await auth.api.signOut({ headers: request.headers, returnHeaders: true })).headers;

export async function action({ request }: ActionFunctionArgs) {
  const form = Object.fromEntries(await request.formData());
  const here = `${localePrefix(request)}/delete-account`;
  const intent = intentSchema.safeParse(form.intent);
  if (!intent.success) throw new Response("Bad request", { status: 400 });
  if (intent.data === "switch_account") throw redirect(here, { headers: await signOut(request) });
  const access = await resolveCurrentAccess(request.headers);
  if (!access.success) {
    // Without a session this request deleted nothing: the page explains and asks to sign in.
    if (access.error.code === "UNAUTHENTICATED") throw redirect(here);
    return data<DeletionAnswer>({ error: "in_doubt" }, { status: 503 });
  }
  if (access.data.status === "verification_required") throw unverified(request);
  const input = deleteAccountRequestSchema.safeParse(form);
  if (!input.success) return data<DeletionAnswer>({ error: "password" }, { status: accountDeletionErrorStatus.INVALID_INPUT });
  const companyId = access.data.status === "company_required" ? null : access.data.company.id as CompanyId;
  const result = await accountDeletion.delete(input.data, { userId: access.data.user.id as UserId }, companyId);
  if (!result.success && result.error.code !== "ACCOUNT_NOT_FOUND") return refusal(result.error.code);
  // Already gone, from another device or with the whole business, is the same as deleted now.
  return data<DeletionAnswer>({ done: result.success ? result.data.deleted : "account" }, { headers: await signOut(request) });
}

// Only a phone known to be offline says that nothing left. After sending, any lost answer is in doubt.
export async function clientAction({ request, serverAction }: ClientActionFunctionArgs) {
  const deleting = (await request.clone().formData()).get("intent") === "delete";
  if (deleting && typeof navigator !== "undefined" && !navigator.onLine) return data<DeletionAnswer>({ error: "offline" }, { status: lostResponseStatus });
  try { return await serverAction<typeof action>(); }
  catch (cause) {
    if (!deleting || !lostResponse(cause)) throw cause;
    return data<DeletionAnswer>({ error: "in_doubt" }, { status: lostResponseStatus });
  }
}

// The confirmation stays without loading again, since the session no longer exists; a changed case loads the new text.
export function shouldRevalidate({ actionResult, defaultShouldRevalidate }: { actionResult?: unknown; defaultShouldRevalidate: boolean }) {
  if (!actionResult || typeof actionResult !== "object") return defaultShouldRevalidate;
  return "error" in actionResult && actionResult.error === "changed";
}

export default function DeleteAccount() {
  const page = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof clientAction>();
  const { pathname } = useLocation();
  const action = localizedPath(pathname, "/delete-account");
  return <DeleteAccountScreen
    page={page} answer={fetcher.data as DeletionAnswer | undefined} pending={fetcher.state !== "idle"}
    onDelete={(password, scope) => void fetcher.submit({ intent: "delete", password, scope }, { method: "post", action })}
    onSwitchAccount={() => void fetcher.submit({ intent: "switch_account" }, { method: "post", action })} />;
}
