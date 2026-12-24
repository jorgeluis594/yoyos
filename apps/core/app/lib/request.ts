import type { z } from "zod";

/** The server's refusal, or status 0 when the browser knew it had no connection and nothing was sent. */
export class RequestError extends Error {
  constructor(readonly status: number, readonly body: unknown) { super(`Request failed (${status})`); }
}

/** A save without a usable answer: the server, or the way to it, may have done it anyway. */
export const inDoubt = (error: unknown) => !(error instanceof RequestError) || error.status === 502 || error.status === 504;

type RequestOptions = RequestInit & Readonly<{ timeoutMs?: number }>;

export async function requestJson<T>(url: string, schema: z.ZodType<T>, { timeoutMs = 15_000, signal, headers, ...init }: RequestOptions = {}): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new RequestError(0, null);
  const sent = new Headers(headers);
  sent.append("Accept", "application/json");
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, { ...init, cache: "no-store", headers: sent, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new RequestError(response.status, await response.json().catch(() => null));
  return schema.parse(response.status === 204 ? null : await response.json());
}

/** Method, JSON header and body of a save. */
export const jsonBody = (method: "POST" | "PUT", body: unknown): RequestInit =>
  ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
