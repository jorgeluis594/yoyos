import { useState } from "react";
import { useTranslation } from "react-i18next";
import { redirect, useLoaderData, useLocation, useNavigate, useRevalidator, type LoaderFunctionArgs } from "react-router";
import { currentAccessDtoSchema } from "@shared/contracts/registration";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { AuthLayout, AuthLayoutDescription, AuthLayoutHeader, AuthLayoutTitle } from "@core/app/components/ui/auth-layout";
import { Button } from "@core/app/components/ui/button";
import { companyPath, localizedPath } from "@core/app/locale";
import { authClient } from "@core/src/shared/infrastructure/auth-client";
import { resolveCurrentAccess } from "@core/src/shared/infrastructure/current-user";

export async function loader({ request }: LoaderFunctionArgs) {
  const { pathname } = new URL(request.url);
  const result = await resolveCurrentAccess(request.headers);
  if (!result.success) {
    if (result.error.code === "UNAUTHENTICATED") throw redirect(localizedPath(pathname, "/login"));
    throw new Response("Service unavailable", { status: 503 });
  }
  switch (result.data.status) {
    case "verification_required": throw redirect(localizedPath(pathname, "/check-email"));
    case "company_required": throw redirect(localizedPath(pathname, "/register"));
    case "ready": throw redirect(companyPath(pathname, result.data.company.country, "/dashboard"));
    case "deactivated": return { company: result.data.company.name };
  }
}

/** Whether the server can be asked again: a navigation without connection would replace this screen with the error one. */
async function canReachServer(): Promise<boolean> {
  try {
    const response = await fetch("/api/me", { cache: "no-store" });
    // Without a session the server was reached: the loader sends the person to sign in.
    return response.status === 401 || (response.ok && currentAccessDtoSchema.safeParse(await response.json()).success);
  } catch {
    return false;
  }
}

export default function AccessDeactivated() {
  const { t } = useTranslation();
  const { company } = useLoaderData<typeof loader>();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const [checking, setChecking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<"retry" | "sign_out" | null>(null);
  const retrying = checking || revalidator.state !== "idle";

  async function retry() {
    setChecking(true);
    setError(null);
    // The loader sends an active person on to their store.
    if (await canReachServer()) await revalidator.revalidate();
    else setError("retry");
    setChecking(false);
  }

  async function signOut() {
    setSigningOut(true);
    setError(null);
    try {
      const result = await authClient.signOut();
      if (result.error) throw result.error;
      void navigate(localizedPath(pathname, "/login"));
    } catch {
      setError("sign_out");
      setSigningOut(false);
    }
  }

  return <AuthLayout>
    <AuthLayoutHeader>
      <AuthLayoutTitle>{t("accessDeactivated.title", { store: company })}</AuthLayoutTitle>
      <AuthLayoutDescription>{t("accessDeactivated.hint")}</AuthLayoutDescription>
    </AuthLayoutHeader>
    {error && <Alert variant="destructive" role="alert"><AlertDescription>{t(error === "retry" ? "accessDeactivated.retryFailed" : "nav.signOutError")}</AlertDescription></Alert>}
    <div className="flex flex-col gap-3">
      <Button type="button" className="min-h-touch" disabled={retrying || signingOut} onClick={() => void retry()}>{t(retrying ? "accessDeactivated.retrying" : "accessDeactivated.retry")}</Button>
      <Button type="button" variant="outline" className="min-h-touch" disabled={signingOut} onClick={() => void signOut()}>{t(signingOut ? "nav.signingOut" : "nav.signOut")}</Button>
    </div>
  </AuthLayout>;
}
