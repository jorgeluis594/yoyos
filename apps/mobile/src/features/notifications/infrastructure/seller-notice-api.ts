import { err, ok } from "@shared/functional";
import { z } from "zod";
import type { Result } from "@shared/result";
import { customerMessageResponseSchema, sellerNoticeTargetResponseSchema, teamNoticeTargetResponseSchema, type CustomerMessageResponse } from "@shared/contracts/seller-notices";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { NoticeTarget, TeamNoticeTarget } from "@mobile/features/notifications/application/open-notice";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const invalidResponse = () => err({ code: "INVALID_RESPONSE" as const, message: "Invalid seller notice response" });
const pathOf = (messageId: string) => `/api/seller-notices/${encodeURIComponent(messageId)}`;
/** Any target of a version 1 answer: a newer core may name one this app does not know. */
const anyTargetSchema = z.object({ version: z.literal(1), target: z.object({ kind: z.string() }) });
const knownTeamTargets: ReadonlySet<string> = new Set(["order", "customer_message", "automatic_replies"]);

export function createSellerNoticeApi(request: Request) {
  return {
    /** Where an order notice opens; the notice's push never carries it. */
    resolveTarget: async (messageId: string): Promise<Result<NoticeTarget, TransportError>> => {
      const raw = await request(pathOf(messageId));
      if (!raw.success) return raw;
      const parsed = sellerNoticeTargetResponseSchema.safeParse(raw.data);
      if (!parsed.success || parsed.data.target.kind === "message") return invalidResponse();
      return ok(parsed.data.target);
    },
    /** Who wrote a message the phone does not have, and when. */
    findCustomerMessage: async (messageId: string): Promise<Result<CustomerMessageResponse, TransportError>> => {
      const raw = await request(`${pathOf(messageId)}/customer-message`);
      if (!raw.success) {
        // The shared client does not know this code: without this a message that is gone would offer a useless retry.
        const gone = z.object({ code: z.literal("CUSTOMER_MESSAGE_NOT_FOUND") }).safeParse(raw.error.http?.body).success;
        return gone ? err({ ...raw.error, code: "NOT_FOUND" as const }) : raw;
      }
      const parsed = customerMessageResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data) : invalidResponse();
    },
    /** Where a team notice opens, or `null` for a target this app does not know. */
    resolveTeamTarget: async (noticeId: string): Promise<Result<TeamNoticeTarget | null, TransportError>> => {
      const raw = await request(`/api/team-notices/${encodeURIComponent(noticeId)}/target`);
      if (!raw.success) return raw;
      const known = teamNoticeTargetResponseSchema.safeParse(raw.data);
      if (known.success) return ok(known.data.target);
      const other = anyTargetSchema.safeParse(raw.data);
      if (!other.success || knownTeamTargets.has(other.data.target.kind)) return err({ code: "INVALID_RESPONSE", message: "Invalid team notice response" });
      return ok(null);
    },
  };
}
