import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { z } from "zod";
import { sellerNoticeTargetResponseSchema, teamNoticeTargetResponseSchema } from "@shared/contracts/seller-notices";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

/** Any target of a version 1 answer: a newer core may name one this app does not know. */
const anyTargetSchema = z.object({ version: z.literal(1), target: z.object({ kind: z.string() }) });

export function createSellerNoticeApi(request: Request) {
  return {
    /** The order an order notice points at; the notice's push never carries it. */
    resolveOrder: async (messageId: string): Promise<Result<string, TransportError>> => {
      const raw = await request(`/api/seller-notices/${encodeURIComponent(messageId)}`);
      if (!raw.success) return raw;
      const parsed = sellerNoticeTargetResponseSchema.safeParse(raw.data);
      if (!parsed.success || parsed.data.target.kind !== "order") return err({ code: "INVALID_RESPONSE", message: "Invalid seller notice response" });
      return ok(parsed.data.target.orderId);
    },
    /** The order a team notice points at, or `null` for any other target. */
    resolveTeamOrder: async (noticeId: string): Promise<Result<string | null, TransportError>> => {
      const raw = await request(`/api/team-notices/${encodeURIComponent(noticeId)}/target`);
      if (!raw.success) return raw;
      const known = teamNoticeTargetResponseSchema.safeParse(raw.data);
      if (known.success) return ok(known.data.target.kind === "order" ? known.data.target.orderId : null);
      const other = anyTargetSchema.safeParse(raw.data);
      if (!other.success || other.data.target.kind === "order") return err({ code: "INVALID_RESPONSE", message: "Invalid team notice response" });
      return ok(null);
    },
  };
}
