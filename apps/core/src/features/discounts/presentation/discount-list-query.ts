import { z } from "zod";
import type { DiscountListCriteria } from "@core/src/features/discounts/application/list-discounts";

const state = z.enum(["active", "scheduled", "off", "ended"]);

/** The criteria in the list's address; an unknown state or page reads as none or 1. */
export function parseDiscountListQuery(params: URLSearchParams): DiscountListCriteria {
  const page = Number(params.get("page") ?? "1");
  const chosen = state.safeParse(params.get("state"));
  return { search: params.get("search")?.trim() || null, state: chosen.success ? chosen.data : null, page: Number.isInteger(page) && page >= 1 ? page : 1 };
}

/** The address of the list with those criteria; what is not chosen is left out. */
export function discountListPath(listPath: string, { search, state, page }: DiscountListCriteria): string {
  const params = new URLSearchParams();
  if (search !== null) params.set("search", search);
  if (state !== null) params.set("state", state);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `${listPath}?${query}` : listPath;
}
