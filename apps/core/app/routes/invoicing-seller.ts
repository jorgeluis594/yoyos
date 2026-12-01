import type { LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import type { SellerAccess } from "@core/src/features/invoicing/application/seller-access";

/** The seller behind the request, built from the session. */
export function sellerOf(context: LoaderFunctionArgs["context"]): SellerAccess {
  const { company, user } = context.get(privateUserContext);
  return { companyId: company.id, userId: user.id, country: company.country };
}

export const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
