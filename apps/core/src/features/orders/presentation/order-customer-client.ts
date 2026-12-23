import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { orderCustomerResponseSchema } from "@shared/contracts/customers";
import type { CurrentCustomerJson } from "@core/src/features/orders/presentation/current-customer";
import { privateFetch } from "@core/app/lib/private-fetch";

/** `GET /api/orders/:id/customer?include=favorite`: the customer the order is tied to now (`null` when it has none), with its «Pago favorito». Fails when it could not be read. */
export async function fetchOrderCustomer(orderId: string): Promise<Result<CurrentCustomerJson | null, { code: "UNREADABLE"; message: string }>> {
  try {
    const response = await privateFetch(`/api/orders/${encodeURIComponent(orderId)}/customer?include=favorite`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15000) });
    if (!response.ok) return err({ code: "UNREADABLE" as const, message: "Unable to read the order customer" });
    const parsed = orderCustomerResponseSchema.safeParse(await response.json());
    return parsed.success ? ok(parsed.data.customer) : err({ code: "UNREADABLE" as const, message: "Unable to read the order customer" });
  } catch {
    return err({ code: "UNREADABLE" as const, message: "Unable to read the order customer" });
  }
}
