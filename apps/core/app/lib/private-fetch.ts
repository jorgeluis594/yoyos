import { apiErrorResponseSchema } from "@shared/contracts/registration";
import { localizedPath } from "@core/app/locale";

/** Query parameter of the page a refused action returns to, so it says why. */
export const deniedParam = "denied";
const deactivatedPath = "/access-deactivated";

function goToDeactivated() {
  window.location.assign(localizedPath(window.location.pathname, deactivatedPath));
}

/** The page loads again with the person's new access and says the action was not allowed. */
function reloadRefused() {
  const url = new URL(window.location.href);
  url.searchParams.set(deniedParam, "role");
  window.location.assign(url.toString());
}

/** Why a route a page calls for data refused it before doing anything. */
export type AccessRefusal = "signed_out" | "forbidden" | "feature_off";

/** The i18n key that says each refusal. */
export const accessRefusalKeys = { signed_out: "sectionRefused.signedOut", forbidden: "nav.roleRefused", feature_off: "sectionRefused.featureOff" } as const;

/**
 * An expired session is redirected to the sign-in page, which `fetch` follows and answers `200` with HTML; a role or feature
 * refusal is the JSON of the API. Either way the request changed nothing. `null` for any other answer.
 */
export async function accessRefusalOf(response: Response): Promise<AccessRefusal | null> {
  if (response.redirected) return new URL(response.url).pathname.endsWith("/login") ? "signed_out" : null;
  if (response.status !== 403) return null;
  const body = apiErrorResponseSchema.safeParse(await response.clone().json().catch(() => null));
  if (!body.success) return null;
  if (body.data.code === "FEATURE_OFF") return "feature_off";
  return body.data.code === "PERMISSION_DENIED" || body.data.code === "ACCESS_DEACTIVATED" ? "forbidden" : null;
}

/**
 * The `fetch` of every client of a private page. The answer is returned as it came, so each client keeps treating it as
 * a failure; on top of that it leaves the page when the person's access changed under an open screen.
 */
export const privateFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.redirected && new URL(response.url).pathname.endsWith(deactivatedPath)) goToDeactivated();
  else if (response.status === 403) {
    const body = apiErrorResponseSchema.safeParse(await response.clone().json().catch(() => null));
    if (body.success && body.data.code === "ACCESS_DEACTIVATED") goToDeactivated();
    else if (body.success && body.data.code === "PERMISSION_DENIED") reloadRefused();
  }
  return response;
};
