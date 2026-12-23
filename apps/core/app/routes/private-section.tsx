import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, Link, Outlet, useLocation, useRouteError } from "react-router";
import { z } from "zod";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { localizedPath } from "@core/app/locale";

const refusalSchema = z.object({ reason: z.enum(["section_forbidden", "feature_off"]) });

export default function PrivateSection() {
  return <Outlet />;
}

/** Inside the private layout, so the menu stays. Any other error keeps going up. */
export function ErrorBoundary() {
  const error = useRouteError();
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const refusal = isRouteErrorResponse(error) ? refusalSchema.safeParse(error.data) : null;
  if (!refusal?.success) throw error;
  const forbidden = refusal.data.reason === "section_forbidden";
  return <ErrorState
    title={t(forbidden ? "sectionRefused.forbidden" : "sectionRefused.featureOff")}
    description={forbidden ? t("sectionRefused.askAdministrator") : undefined}
    action={<Button asChild className="min-h-touch"><Link to={localizedPath(pathname, "/dashboard")}>{t("sectionRefused.home")}</Link></Button>}
  />;
}
