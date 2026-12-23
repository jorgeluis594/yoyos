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
