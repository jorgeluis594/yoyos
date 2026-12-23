import { z } from "zod";
import { imageResponseSchema } from "@shared/contracts/images";
import { paymentMethodApiErrorSchema, paymentMethodResponseSchema, paymentMethodsResponseSchema, paymentQrCheckResponseSchema,
  type CreatePaymentMethodRequest, type PaymentMethodResponse, type PaymentMethodsResponse, type UpdatePaymentMethodRequest } from "@shared/contracts/payment-methods";
import type { Failure, Result } from "@shared/result";
import { privateFetch } from "@core/app/lib/private-fetch";

/** Initial value, adjustable: how long a save waits before the screen reports it «in doubt». */
export const requestTimeoutMs = 15_000;

type ApiCode = z.infer<typeof paymentMethodApiErrorSchema>["code"];
/** NOT_SENT: nothing left the browser. IN_DOUBT: it may have reached the server. UNKNOWN: an answer we cannot read. */
export type ClientErrorCode = ApiCode | "NOT_SENT" | "IN_DOUBT" | "UNKNOWN";
export type ClientError = Readonly<{ message: string; code: ClientErrorCode; method?: PaymentMethodResponse }>;
export type ClientResult<T> = Result<T, ClientError>;

export type PaymentMethodsClient = Readonly<{
  list: () => Promise<ClientResult<PaymentMethodsResponse>>;
  create: (request: CreatePaymentMethodRequest) => Promise<ClientResult<PaymentMethodResponse>>;
  update: (id: string, request: UpdatePaymentMethodRequest) => Promise<ClientResult<PaymentMethodResponse>>;
  setVisibility: (id: string, visibleToBuyers: boolean) => Promise<ClientResult<PaymentMethodResponse>>;
  reorder: (ids: readonly string[]) => Promise<ClientResult<PaymentMethodsResponse>>;
  remove: (id: string) => Promise<ClientResult<null>>;
  checkQr: (imageId: string) => Promise<ClientResult<"verified" | "not_a_qr">>;
  uploadImage: (file: File) => Promise<ClientResult<{ id: string; url: string }>>;
}>;

const base = "/api/company/payment-methods";
const fail = (code: ClientErrorCode, method?: PaymentMethodResponse): Failure<ClientError> =>
  ({ success: false, error: { message: code, code, ...(method ? { method } : {}) } });

async function send<T>(url: string, init: RequestInit, parse: (body: unknown) => T | null): Promise<ClientResult<T>> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return fail("NOT_SENT");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await privateFetch(url, { ...init, signal: controller.signal });
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => undefined);
    if (response.ok) {
      const data = parse(body);
      return data === null ? fail("IN_DOUBT") : { success: true, data };
    }
    if (response.status === 502 || response.status === 504) return fail("IN_DOUBT");
    const error = paymentMethodApiErrorSchema.safeParse(body);
    return error.success ? fail(error.data.code, error.data.method) : fail("UNKNOWN");
  } catch {
    return fail("IN_DOUBT");
  } finally { clearTimeout(timer); }
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const parser = <S extends z.ZodType>(schema: S) => (body: unknown): z.infer<S> | null => {
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
};

export const paymentMethodsClient: PaymentMethodsClient = {
  list: () => send(base, { method: "GET" }, parser(paymentMethodsResponseSchema)),
  create: async (request) => mapMethod(await send(base, json("POST", request), parser(paymentMethodResponseSchema))),
  update: async (id, request) => mapMethod(await send(`${base}/${id}`, json("PUT", request), parser(paymentMethodResponseSchema))),
  setVisibility: async (id, visibleToBuyers) => mapMethod(await send(`${base}/${id}/visibility`, json("PUT", { visibleToBuyers }), parser(paymentMethodResponseSchema))),
  reorder: (ids) => send(`${base}/order`, json("PUT", { ids }), parser(paymentMethodsResponseSchema)),
  remove: (id) => send(`${base}/${id}`, { method: "DELETE" }, () => true).then((result): ClientResult<null> => result.success ? { success: true, data: null } : result),
  checkQr: async (imageId) => {
    const result = await send(`${base}/qr-checks`, json("POST", { imageId }), parser(paymentQrCheckResponseSchema));
    return result.success ? { success: true, data: result.data.status } : result;
  },
  uploadImage: async (file) => {
    const body = new FormData(); body.append("file", file);
    return send("/api/images", { method: "POST", body }, parser(imageResponseSchema));
  },
};

function mapMethod(result: ClientResult<{ method: PaymentMethodResponse }>): ClientResult<PaymentMethodResponse> {
  return result.success ? { success: true, data: result.data.method } : result;
}
