import type { ClientActionFunctionArgs, ClientLoaderFunctionArgs, ShouldRevalidateFunctionArgs } from "react-router";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";
import { replyAction, type DiscountActionResult } from "@core/src/features/discounts/presentation/discount-actions";

/** A request that never reached the server was not sent; a gateway failure after it left is in doubt and the screen verifies it. */
export async function discountClientAction<T>({ serverAction }: Pick<ClientActionFunctionArgs, "serverAction">) {
  try { return await serverAction<T>(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    const failure: DiscountActionResult = { ok: false, code: lost === "offline" ? "NOT_SENT" : "IN_DOUBT" };
    return replyAction(failure, lostResponseStatus);
  }
}

/**
 * The checks and the product search are asked through a fetcher, and a fetcher error replaces the whole page with its error state.
 * A lost answer becomes a value the screen handles; redirects, client errors and page loads keep their usual handling.
 */
export async function discountClientLoader<T>({ request, serverLoader }: Pick<ClientLoaderFunctionArgs, "request" | "serverLoader">) {
  try { return await serverLoader<T>(); }
  catch (cause) {
    const params = new URL(request.url).searchParams;
    if (!lostResponse(cause) || (!params.has("check") && !params.has("search"))) throw cause;
    return params.has("check") ? { checkFailed: true as const } : { search: null };
  }
}

/** The screen itself decides what to reload after saving: an automatic reload would replace the form that is still reading its answer. */
export const keepAfterAction = ({ formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formMethod && formMethod !== "GET" ? false : defaultShouldRevalidate;
