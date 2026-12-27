import { z } from "zod";
import { orderTicketResponseSchema } from "@shared/contracts/order-ticket";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { TicketError, TicketSource } from "@mobile/features/tickets/application/contracts";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const invoicingOffSchema = z.object({ code: z.literal("INVOICING_UNAVAILABLE") });

function ticketError(error: TransportError): TicketError {
  if (error.code === "OPERATION_CANCELLED") return { code: "CANCELLED", message: error.message };
  if (error.code === "NETWORK_ERROR") return { code: "NO_CONNECTION", message: error.message };
  if (invoicingOffSchema.safeParse(error.http?.body).success) return { code: "INVOICING_UNAVAILABLE", message: error.message };
  return { code: "FAILED", message: error.message };
}

export function createTicketApi(request: Request): TicketSource {
  return {
    download: async (orderId, language, signal) => {
      const raw = await request(`/api/orders/${orderId}/ticket?language=${language}`, { signal });
      if (!raw.success) return err(ticketError(raw.error));
      const parsed = orderTicketResponseSchema.safeParse(raw.data);
      return parsed.success ? ok(parsed.data) : err({ code: "FAILED", message: "Invalid ticket response" });
    },
  };
}
