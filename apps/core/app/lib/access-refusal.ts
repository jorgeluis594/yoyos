import { apiErrorResponseSchema } from "@shared/contracts/registration";
import { localizedPath } from "@core/app/locale";
import { RequestError } from "@core/app/lib/request";

/** Query parameter of the page a refused action returns to, so it says why. */
export const deniedParam = "denied";
export const deactivatedPath = "/access-deactivated";

/** Why a route a page calls for data refused it before doing anything. */
export type AccessRefusal = "signed_out" | "forbidden" | "feature_off";

/** The i18n key that says each refusal. */
export const accessRefusalKeys = { signed_out: "sectionRefused.signedOut", forbidden: "nav.roleRefused", feature_off: "sectionRefused.featureOff" } as const;

function forbiddenCode(error: unknown) {
  if (!(error instanceof RequestError) || error.status !== 403) return null;
  const body = apiErrorResponseSchema.safeParse(error.body);
  return body.success ? body.data.code : null;
}

/** `null` for any answer that is not a refusal of access. */
export function refusalOf(error: unknown): AccessRefusal | null {
  if (error instanceof RequestError && error.status === 401) return "signed_out";
  const code = forbiddenCode(error);
  if (code === "FEATURE_OFF") return "feature_off";
  return code === "PERMISSION_DENIED" || code === "ACCESS_DEACTIVATED" ? "forbidden" : null;
}

export function goToDeactivated() {
  window.location.assign(localizedPath(window.location.pathname, deactivatedPath));
}

/** Leaves the screen when the person's access changed under it; an expired session or a feature that is off stays. */
export function leaveWhenRefused(error: unknown) {
  const code = forbiddenCode(error);
  if (code === "ACCESS_DEACTIVATED") goToDeactivated();
  else if (code === "PERMISSION_DENIED") {
    // The page loads again with the person's new access and says the action was not allowed.
    const url = new URL(window.location.href);
    url.searchParams.set(deniedParam, "role");
    window.location.assign(url.toString());
  }
}
