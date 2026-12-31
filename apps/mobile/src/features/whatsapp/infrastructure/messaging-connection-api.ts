import {
  messagingConnectionResponseSchema, reportLinkedNumberRequestSchema, reportLinkedNumberResponseSchema,
  type MessagingConnectionResponse, type ReportLinkedNumberResponse,
} from "@shared/contracts/messaging-connection";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** The phone reads nothing until the report ends, so an unanswered one has to be given up. */
const REPORT_TIMEOUT_MS = 15_000;

const invalidResponse = { code: "INVALID_RESPONSE" as const, message: "Invalid messaging connection response" };

/** Aborts the request and also stops waiting for it: it may be stuck before the point where it reads the signal. */
async function withTimeLimit(ms: number, send: (signal: AbortSignal) => ReturnType<Request>): ReturnType<Request> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<Awaited<ReturnType<Request>>>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(err({ code: "NETWORK_ERROR", message: "The request took too long" }));
    }, ms);
  });
  try {
    return await Promise.race([send(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

export function createMessagingConnectionApi(request: Request) {
  return {
    async read(): Promise<Result<MessagingConnectionResponse["connection"], TransportError>> {
      const raw = await request("/api/messaging-connection");
      if (!raw.success) return raw;
      const parsed = messagingConnectionResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data.connection) : err(invalidResponse);
    },
    async reportLinkedNumber(accountId: string, phoneNumber: string): Promise<Result<ReportLinkedNumberResponse["result"], TransportError>> {
      const body = reportLinkedNumberRequestSchema.safeParse({ version: 1, accountId, phoneNumber });
      if (!body.success) return err(invalidResponse);
      const raw = await withTimeLimit(REPORT_TIMEOUT_MS, (signal) =>
        request("/api/messaging-connection/linked-number", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body.data), signal }));
      if (!raw.success) return raw;
      const parsed = reportLinkedNumberResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data.result) : err(invalidResponse);
    },
  } as const;
}
