import { AuthForm } from "@/components/auth-form";
import { redirect, useLoaderData } from "react-router";
import { resolveCurrentAccess } from "@core/src/shared/infrastructure/current-user";
import { localizedPath } from "@core/app/locale";
import { cameFromInvitation, invitationsFromApp, keepingOrigin } from "@core/app/invitation-origin";

export async function loader({ request }: { request: Request }) {
  const result = await resolveCurrentAccess(request.headers);
  if (!result.success && result.error.code !== "UNAUTHENTICATED") {
    throw new Response("Service unavailable", { status: result.error.code === "PERSISTENCE_UNAVAILABLE" || result.error.code === "AUTH_SERVICE_UNAVAILABLE" ? 503 : 500 });
  }
  const { pathname, search, searchParams } = new URL(request.url);
  const path = (target: string) => localizedPath(pathname, target);
  if (result.success && result.data.status === "verification_required") throw redirect(path(keepingOrigin("/check-email", search)));
  if (result.success && result.data.status === "ready") throw redirect(path("/dashboard"));
  if (result.success && result.data.status === "deactivated") throw redirect(path("/access-deactivated"));
  // Named, not excluded: a new status must not get the company form.
  const pendingCompany = result.success && result.data.status === "company_required";
  // An invitation is offered before the company form, which only «Crear mi propia empresa» opens directly.
  if (pendingCompany && searchParams.get("create") !== "1") throw redirect(path(cameFromInvitation(search) ? "/invitations" : invitationsFromApp));
  return { pendingCompany };
}

export default function Register() {
  const { pendingCompany } = useLoaderData<typeof loader>();
  return <AuthForm mode="register" pendingCompany={pendingCompany} />;
}
