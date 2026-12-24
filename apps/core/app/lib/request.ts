import type { z } from "zod";
import { branchesHeader } from "@shared/contracts/branches";

/** The server's refusal, or status 0 when the browser knew it had no connection and nothing was sent. */
export class RequestError extends Error {
  constructor(readonly status: number, readonly body: unknown) { super(`Request failed (${status})`); }
}

/** A save without a usable answer: the server, or the way to it, may have done it anyway. */
export const inDoubt = (error: unknown) => !(error instanceof RequestError) || error.status === 502 || error.status === 504;

type RequestOptions = RequestInit & Readonly<{ timeoutMs?: number }>;

async function send(url: string, { timeoutMs = 15_000, signal, headers, ...init }: RequestOptions): Promise<Response> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) throw new RequestError(0, null);
  const sent = new Headers(headers);
  sent.append("Accept", "application/json");
  // Core takes a request without it for an installed app. Set here for what goes through `requestJson` and `requestFile`;
  // the calls that use `fetch` directly name no place.
  sent.set(branchesHeader, "1");
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await fetch(url, { ...init, cache: "no-store", headers: sent, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new RequestError(response.status, await response.json().catch(() => null));
  return response;
}

export async function requestJson<T>(url: string, schema: z.ZodType<T>, options: RequestOptions = {}): Promise<T> {
  const response = await send(url, options);
  // A successful answer that cannot be read is not a `fetch` that failed (a `TypeError`): the server did answer.
  const body = response.status === 204 ? null : await response.json().catch((cause: unknown) => { throw new Error("Unreadable answer", { cause }); });
  return schema.parse(body);
}

export async function requestFile(url: string, options: RequestOptions = {}): Promise<Readonly<{ blob: Blob; headers: Headers }>> {
  const response = await send(url, options);
  return { blob: await response.blob(), headers: response.headers };
}

/** Method, JSON header and body of a save. */
export const jsonBody = (method: "POST" | "PUT", body: unknown, headers?: Readonly<Record<string, string>>): RequestInit =>
  ({ method, headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body) });
