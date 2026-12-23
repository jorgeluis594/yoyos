import { accountInvitationsResponseSchema, joinCompanyResponseSchema, type AccountInvitationsResponse, type JoinCompanyResponse } from "@shared/contracts/invitations";
import { apiErrorCodeSchema } from "@shared/contracts/registration";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { z } from "zod";
import type { TransportError } from "@/shared/application/transport-error";

export type JoinCompanyError = TransportError | Readonly<{ code: "INVITATION_UNAVAILABLE" | "ALREADY_IN_COMPANY"; message: string }>;

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;

const refusalSchema = z.object({ code: apiErrorCodeSchema });
const invalid = { code: "INVALID_RESPONSE", message: "Server returned invalid invitation data" } as const;

function joinError(error: TransportError): JoinCompanyError {
  const refusal = refusalSchema.safeParse(error.http?.body);
  const code = refusal.success ? refusal.data.code : null;
  return code === "INVITATION_UNAVAILABLE" || code === "ALREADY_IN_COMPANY" ? { code, message: error.message } : error;
}

export function createInvitationsApi(request: Request) {
  return {
    list: async (): Promise<Result<AccountInvitationsResponse, TransportError>> => {
      const response = await request("/api/invitations");
      if (!response.success) return response;
      const parsed = accountInvitationsResponseSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err(invalid);
    },
    join: async (companyId: string): Promise<Result<JoinCompanyResponse, JoinCompanyError>> => {
      const response = await request("/api/invitations/join", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId }),
      });
      if (!response.success) return err(joinError(response.error));
      const parsed = joinCompanyResponseSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err(invalid);
    },
  };
}
