import { customerConflictsResponseSchema, customerSearchResponseSchema, type CustomerDocumentJson } from "@shared/contracts/customers";
import type { z } from "zod";
import { privateFetch } from "@core/app/lib/private-fetch";

export type CustomerSearchAnswer = z.output<typeof customerSearchResponseSchema>;
export type CustomerConflictsAnswer = z.output<typeof customerConflictsResponseSchema>;

async function post<T>(url: string, body: unknown, schema: z.ZodType<T>, signal: AbortSignal): Promise<T | null> {
  const response = await privateFetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) return null;
  const parsed = schema.safeParse(await response.json());
  return parsed.success ? parsed.data : null;
}

/** `POST /api/customers/search`: the company's customers whose document or phone starts with `q`, with their «Pago favorito». `null` when the request fails or answers something else. */
export const fetchCustomerSearch = (q: string, signal: AbortSignal): Promise<CustomerSearchAnswer | null> =>
  post("/api/customers/search?include=favorite", { q }, customerSearchResponseSchema, signal).catch(() => null);

/** `POST /api/customers/conflicts`: who already has this phone or document. `null` when it could not be checked. */
export const fetchCustomerConflicts = (phone: string, document: CustomerDocumentJson | null, signal: AbortSignal): Promise<CustomerConflictsAnswer | null> =>
  post("/api/customers/conflicts", { phone, document }, customerConflictsResponseSchema, signal).catch(() => null);
