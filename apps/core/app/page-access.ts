import { data, redirect, type LoaderFunctionArgs } from "react-router";
import type { CompanyId } from "@shared/identity";
import { privateUserContext } from "@core/app/private-user-context";
import type { Permission } from "@core/src/features/users";
import { isFeatureOn } from "@core/src/features/business-features/composition";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";
import { log } from "@core/src/shared/infrastructure/logger";

/** Why a private page is not shown; `private-section.tsx` renders it with the menu still on screen. */
export type SectionRefusal = "section_forbidden" | "feature_off";
/** Query parameter of the page a refused action returns to, so it says why. */
export const deniedParam = "denied";

type Context = LoaderFunctionArgs["context"];
const refuse = (reason: SectionRefusal) => data({ reason }, { status: 403 });

function hasPermission(context: Context, permission: Permission): boolean {
  const { permissions, company, user } = context.get(privateUserContext);
  if (permissions.includes(permission)) return true;
  log.info({ event: "access_refused", companyId: company.id, userId: user.id, permission }, "access_refused");
  return false;
}

export function requirePagePermission(context: Context, permission: Permission): void {
  if (!hasPermission(context, permission)) throw refuse("section_forbidden");
}

/** An action of an old screen changes nothing and returns to the page, which loads with the person's new access. */
export function requireActionPermission(context: Context, request: Request, permission: Permission): void {
  if (hasPermission(context, permission)) return;
  const url = new URL(request.url);
  url.searchParams.set(deniedParam, "role");
  throw redirect(`${url.pathname}${url.search}`);
}

export function requirePageFeature(context: Context, feature: FeatureKey): void {
  if (!context.get(privateUserContext).features.includes(feature)) throw refuse("feature_off");
}

/** For a page without a person: a feature that is off answers like a page that does not exist. */
export async function requirePublicFeature(companyId: CompanyId, feature: FeatureKey): Promise<void> {
  const on = await isFeatureOn(companyId, feature);
  if (!on.success) throw new Response("Service unavailable", { status: 503 });
  if (!on.data) throw new Response("Not found", { status: 404 });
}
