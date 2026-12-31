import {
  messagingConnectionResponseSchema, reportLinkedNumberRequestSchema, reportLinkedNumberResponseSchema,
  type MessagingConnectionResponse, type ReportLinkedNumberResponse,
} from "@shared/contracts/messaging-connection";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const invalidResponse = { code: "INVALID_RESPONSE" as const, message: "Invalid messaging connection response" };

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
      const raw = await request("/api/messaging-connection/linked-number", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body.data) });
      if (!raw.success) return raw;
      const parsed = reportLinkedNumberResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data.result) : err(invalidResponse);
    },
  } as const;
}
