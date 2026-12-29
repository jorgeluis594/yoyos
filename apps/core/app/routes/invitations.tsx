import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, redirect, useLoaderData, useLocation, useNavigate, useRevalidator, type LoaderFunctionArgs } from "react-router";
import type { UserId } from "@shared/identity";
import { joinCompanyResponseSchema } from "@shared/contracts/invitations";
import type { TeamRole } from "@shared/contracts/team";
import { apiErrorResponseSchema, type ApiErrorCode } from "@shared/contracts/registration";
import { AuthForm } from "@core/app/components/auth-form";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { AuthLayout, AuthLayoutDescription, AuthLayoutHeader, AuthLayoutTitle } from "@core/app/components/ui/auth-layout";
import { Button } from "@core/app/components/ui/button";
import { companyPath, localizedPath } from "@core/app/locale";
import { cameFromApp, fromInvitation } from "@core/app/invitation-origin";
import { authClient } from "@core/src/shared/infrastructure/auth-client";
import { resolveCurrentAccess } from "@core/src/shared/infrastructure/current-user";
import { myInvitations } from "@core/src/features/team/composition";

type Offer = Readonly<{ companyId: string; companyName: string; role: TeamRole }>;
type Screen =
  | Readonly<{ state: "offered"; invitations: readonly Offer[] }>
  | Readonly<{ state: "empty"; email: string; fromEmail: boolean }>
  | Readonly<{ state: "taken"; current: string; stores: readonly string[] }>
  | Readonly<{ state: "failed" }>;

export async function loader({ request }: LoaderFunctionArgs): Promise<Screen> {
  const { pathname, search } = new URL(request.url);
  const fromEmail = !cameFromApp(search);
  const result = await resolveCurrentAccess(request.headers);
  if (!result.success) {
    if (result.error.code === "UNAUTHENTICATED") throw redirect(localizedPath(pathname, fromEmail ? fromInvitation("/register") : "/register"));
    throw new Response("Service unavailable", { status: 503 });
  }
  const access = result.data;
  if (access.status === "verification_required") throw redirect(localizedPath(pathname, fromEmail ? fromInvitation("/check-email") : "/check-email"));
  if (access.status === "deactivated") throw redirect(companyPath(pathname, access.company.country, "/access-deactivated"));
  const home = () => redirect(access.status === "ready" ? companyPath(pathname, access.company.country, "/dashboard") : localizedPath(pathname, "/dashboard"));
  const listed = await myInvitations.list(access.user.id as UserId);
  if (!listed.success) return { state: "failed" };
  const { email, currentCompanyName, invitations } = listed.data;
  if (access.status === "ready") {
    // Someone who already has a business only reads why the others cannot be joined.
    if (invitations.length === 0 || currentCompanyName === null) throw home();
    return { state: "taken", current: currentCompanyName, stores: invitations.map((invitation) => invitation.companyName) };
  }
  if (invitations.length === 0) return { state: "empty", email, fromEmail };
  return { state: "offered", invitations: invitations.map(({ companyId, companyName, role }) => ({ companyId, companyName, role })) };
}

/** A public page, with no panel session or query client yet. */
async function joinCompany(companyId: string): Promise<"joined" | ApiErrorCode | "UNKNOWN"> {
  try {
    const response = await fetch("/api/invitations/join", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ companyId }), signal: AbortSignal.timeout(15_000) });
    const body: unknown = await response.json();
    if (response.ok) return joinCompanyResponseSchema.safeParse(body).success ? "joined" : "UNKNOWN";
    const refused = apiErrorResponseSchema.safeParse(body);
    return refused.success ? refused.data.code : "UNKNOWN";
  } catch { return "UNKNOWN"; }
}

export default function Invitations() {
  const { t } = useTranslation();
  const screen = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [joining, setJoining] = useState<string | null>(null);
  const [problem, setProblem] = useState<"invitations.unavailable" | "invitations.notSaved" | "nav.signOutError" | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const busy = joining !== null || signingOut;

  async function join(companyId: string) {
    setJoining(companyId);
    setProblem(null);
    const result = await joinCompany(companyId);
    if (result === "joined") { await navigate(localizedPath(pathname, "/dashboard")); return; }
    // With a business meanwhile, the reloaded page says which one.
    if (result !== "ALREADY_IN_COMPANY") setProblem(result === "INVITATION_UNAVAILABLE" ? "invitations.unavailable" : "invitations.notSaved");
    await revalidator.revalidate();
    setJoining(null);
  }

  async function signOut() {
    setSigningOut(true);
    setProblem(null);
    try {
      const result = await authClient.signOut();
      if (result.error) throw result.error;
      // Signing in with the invited email comes back here.
      await navigate(localizedPath(pathname, screen.state === "empty" && screen.fromEmail ? fromInvitation("/login") : "/login"));
    } catch {
      setProblem("nav.signOutError");
      setSigningOut(false);
    }
  }

  const alert = problem && <Alert variant="destructive" role="alert"><AlertDescription>{t(problem)}</AlertDescription></Alert>;
  const signOutButton = <Button type="button" variant="ghost" className="min-h-touch" disabled={busy} onClick={() => void signOut()}>{t(signingOut ? "nav.signingOut" : "nav.signOut")}</Button>;
  const joinButton = (offer: Offer) => <Button type="button" className="min-h-touch" disabled={busy} onClick={() => void join(offer.companyId)}>{t(joining === offer.companyId ? "invitations.joining" : "invitations.join")}</Button>;
  const createOwn = busy
    ? <Button type="button" variant="outline" className="min-h-touch" disabled>{t("invitations.createOwn")}</Button>
    : <Button asChild variant="outline" className="min-h-touch"><Link to={`${localizedPath(pathname, "/register")}?create=1`}>{t("invitations.createOwn")}</Link></Button>;

  if (screen.state === "empty" && !screen.fromEmail) return <AuthForm mode="register" pendingCompany notice={alert} />;

  if (screen.state === "empty") return <AuthForm mode="register" pendingCompany notice={<div className="flex flex-col items-start gap-2">
    {alert}
    <p role="status" className="text-sm">{t("invitations.none", { email: screen.email })} {t("invitations.otherEmail")}</p>
    {signOutButton}
  </div>} />;

  if (screen.state === "failed") return <AuthLayout>
    <AuthLayoutHeader><AuthLayoutTitle>{t("invitations.readFailed")}</AuthLayoutTitle></AuthLayoutHeader>
    {alert}
    <div className="flex flex-col gap-3">
      <Button type="button" className="min-h-touch" disabled={revalidator.state !== "idle"} onClick={() => void revalidator.revalidate()}>{t("invitations.retry")}</Button>
      {signOutButton}
    </div>
  </AuthLayout>;

  if (screen.state === "taken") return <AuthLayout>
    <AuthLayoutHeader>
      <AuthLayoutTitle>{t("invitations.taken", { store: screen.current })}</AuthLayoutTitle>
      {screen.stores.map((store) => <AuthLayoutDescription key={store}>{t("invitations.takenHint", { store })}</AuthLayoutDescription>)}
    </AuthLayoutHeader>
    {alert}
    <div className="flex flex-col gap-3">
      <Button asChild className="min-h-touch"><Link to={localizedPath(pathname, "/dashboard")}>{t("invitations.home")}</Link></Button>
      {signOutButton}
    </div>
  </AuthLayout>;

  const [first, ...rest] = screen.invitations;
  const titleOf = (offer: Offer) => t("invitations.offeredTitle", { store: offer.companyName, role: t(`team.roles.${offer.role}`) });
  return <AuthLayout>
    <AuthLayoutHeader>
      <AuthLayoutTitle>{rest.length === 0 ? titleOf(first) : t("invitations.severalTitle")}</AuthLayoutTitle>
      {rest.length === 0 && <AuthLayoutDescription>{t(`team.roleHints.${first.role}`)}</AuthLayoutDescription>}
    </AuthLayoutHeader>
    {alert}
    <div className="flex flex-col gap-3">
      {rest.length === 0 ? joinButton(first) : <ul className="flex flex-col gap-4">
        {screen.invitations.map((offer) => <li key={offer.companyId} className="flex flex-col gap-2">
          <h2 className="text-base font-semibold">{titleOf(offer)}</h2>
          <p className="text-sm text-muted-foreground">{t(`team.roleHints.${offer.role}`)}</p>
          {joinButton(offer)}
        </li>)}
      </ul>}
      {createOwn}
      {signOutButton}
    </div>
  </AuthLayout>;
}
