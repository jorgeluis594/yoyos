import { data, redirect, type LoaderFunctionArgs } from "react-router";
import type { CompanyId } from "@shared/identity";
import { deniedParam } from "@core/app/lib/access-refusal";
import { privateUserContext } from "@core/app/private-user-context";
import type { Permission } from "@core/src/features/users";
import { isFeatureOn } from "@core/src/features/business-features/composition";
import type { FeatureKey } from "@core/src/features/business-features/domain/feature";
import { log } from "@core/src/shared/infrastructure/logger";

/** Why a private page is not shown; `private-section.tsx` renders it with the menu still on screen. */
export type SectionRefusal = "section_forbidden" | "feature_off" | "warehouse_forbidden";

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

/** A page whose address names a warehouse the person does not see: no units of it are shown. */
export const refusedWarehouse = () => refuse("warehouse_forbidden");

/** An action of an old screen changes nothing and returns to the page, which loads with the person's new access. */
export function requireActionPermission(context: Context, request: Request, permission: Permission): void {
  if (hasPermission(context, permission)) return;
  const url = new URL(request.url);
  url.searchParams.set(deniedParam, "role");
  throw redirect(`${url.pathname}${url.search}`);
}

const resourceRefused = (code: "PERMISSION_DENIED" | "FEATURE_OFF") =>
  Response.json({ code, error: code === "FEATURE_OFF" ? "Feature is off" : "Permission denied" }, { status: 403, headers: { "Cache-Control": "no-store" } });

/** The guard of a route a page calls for data: the JSON refusal of the API, or `null` when the person may go on. */
export function resourceRefusal(context: Context, permission: Permission, feature?: FeatureKey): Response | null {
  if (!hasPermission(context, permission)) return resourceRefused("PERMISSION_DENIED");
  if (feature && !context.get(privateUserContext).features.includes(feature)) return resourceRefused("FEATURE_OFF");
  return null;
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
