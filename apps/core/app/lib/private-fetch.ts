import { deactivatedPath, goToDeactivated, leaveWhenRefused, refusalOf, type AccessRefusal } from "@core/app/lib/access-refusal";
import { RequestError } from "@core/app/lib/request";

export { accessRefusalKeys, type AccessRefusal } from "@core/app/lib/access-refusal";

const errorOf = async (response: Response) => new RequestError(response.status, await response.clone().json().catch(() => null));

/**
 * An expired session answers `401` to a request that asks for JSON, and otherwise redirects to the sign-in page, which `fetch`
 * follows and answers `200` with HTML. Either way the request changed nothing. `null` for any answer that is not a refusal.
 */
export async function accessRefusalOf(response: Response): Promise<AccessRefusal | null> {
  if (response.redirected) return new URL(response.url).pathname.endsWith("/login") ? "signed_out" : null;
  return response.ok ? null : refusalOf(await errorOf(response));
}

/**
 * The `fetch` of every client of a private page. The answer is returned as it came, so each client keeps treating it as
 * a failure; on top of that it leaves the page when the person's access changed under an open screen.
 */
export const privateFetch: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  if (response.redirected && new URL(response.url).pathname.endsWith(deactivatedPath)) goToDeactivated();
  else if (response.status === 403) leaveWhenRefused(await errorOf(response));
  return response;
};
