import { useTranslation } from "react-i18next";
import { isRouteErrorResponse, Link, useLocation } from "react-router";
import { z } from "zod";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { localizedPath } from "@core/app/locale";
import type { SectionRefusal } from "@core/app/page-access";

const refusalSchema = z.object({ reason: z.enum(["section_forbidden", "feature_off", "warehouse_forbidden"]) });

/** The refusal of a page guard, or null for any other error. A page with its own boundary asks this first. */
export function sectionRefusalOf(error: unknown): SectionRefusal | null {
  const parsed = isRouteErrorResponse(error) ? refusalSchema.safeParse(error.data) : null;
  return parsed?.success ? parsed.data.reason : null;
}

export function SectionRefused({ reason }: Readonly<{ reason: SectionRefusal }>) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const forbidden = reason === "section_forbidden";
  return <ErrorState
    title={t(reason === "warehouse_forbidden" ? "sectionRefused.warehouse" : forbidden ? "sectionRefused.forbidden" : "sectionRefused.featureOff")}
    description={forbidden ? t("sectionRefused.askAdministrator") : undefined}
    action={<Button asChild className="min-h-touch"><Link to={localizedPath(pathname, "/dashboard")}>{t("sectionRefused.home")}</Link></Button>}
  />;
}
