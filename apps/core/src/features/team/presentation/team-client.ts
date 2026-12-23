import type { z } from "zod";
import { apiErrorResponseSchema, type ApiErrorCode } from "@shared/contracts/registration";
import { joinCompanyResponseSchema, type JoinCompanyResponse } from "@shared/contracts/invitations";
import { invitePersonResponseSchema, memberResponseSchema, resendInvitationResponseSchema, teamResponseSchema,
  type InvitePersonRequest, type InvitePersonResponse, type ResendInvitationResponse, type TeamMember, type TeamResponse, type TeamRole } from "@shared/contracts/team";
import type { Failure, Result } from "@shared/result";
import { privateFetch } from "@core/app/lib/private-fetch";

/** Initial value, adjustable: how long a change waits before the screen reports it «in doubt». It covers the email wait of core. */
export const requestTimeoutMs = 15_000;

/** NOT_SENT: nothing left the browser. IN_DOUBT: it may have reached the server. UNKNOWN: an answer we cannot read. */
export type ClientErrorCode = ApiErrorCode | "NOT_SENT" | "IN_DOUBT" | "UNKNOWN";
export type ClientResult<T> = Result<T, Readonly<{ code: ClientErrorCode; message: string }>>;
type ChangedMember = Pick<TeamMember, "id" | "name" | "role" | "active">;

export type TeamClient = Readonly<{
  load: () => Promise<ClientResult<TeamResponse>>;
  invite: (request: InvitePersonRequest) => Promise<ClientResult<InvitePersonResponse>>;
  resend: (invitationId: string, language: "es" | "pt") => Promise<ClientResult<ResendInvitationResponse>>;
  cancel: (invitationId: string) => Promise<ClientResult<null>>;
  changeRole: (memberId: string, role: TeamRole) => Promise<ClientResult<ChangedMember>>;
  setAccess: (memberId: string, active: boolean) => Promise<ClientResult<ChangedMember>>;
}>;

const fail = (code: ClientErrorCode): Failure<{ code: ClientErrorCode; message: string }> => ({ success: false, error: { code, message: code } });

async function send<T>(request: typeof fetch, url: string, init: RequestInit, parse: (body: unknown) => T | null): Promise<ClientResult<T>> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return fail("NOT_SENT");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await request(url, { ...init, signal: controller.signal });
    const body: unknown = response.status === 204 ? null : await response.json().catch(() => undefined);
    if (response.ok) {
      const data = parse(body);
      return data === null && response.status !== 204 ? fail("IN_DOUBT") : { success: true, data: data as T };
    }
    if (response.status === 502 || response.status === 504) return fail("IN_DOUBT");
    const error = apiErrorResponseSchema.safeParse(body);
    return fail(error.success ? error.data.code : "UNKNOWN");
  } catch {
    return fail("IN_DOUBT");
  } finally { clearTimeout(timer); }
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const parser = <S extends z.ZodType>(schema: S) => (body: unknown): z.infer<S> | null => {
  const parsed = schema.safeParse(body);
  return parsed.success ? parsed.data : null;
};
const member = async (url: string, body: unknown): Promise<ClientResult<ChangedMember>> => {
  const result = await send(privateFetch, url, json("PUT", body), parser(memberResponseSchema));
  return result.success ? { success: true, data: result.data.member } : result;
};
const base = "/api/team";

export const teamClient: TeamClient = {
  load: () => send(privateFetch, base, { method: "GET" }, parser(teamResponseSchema)),
  invite: (request) => send(privateFetch, `${base}/invitations`, json("POST", request), parser(invitePersonResponseSchema)),
  resend: (id, language) => send(privateFetch, `${base}/invitations/${id}/resend`, json("POST", { language }), parser(resendInvitationResponseSchema)),
  cancel: (id) => send(privateFetch, `${base}/invitations/${id}`, { method: "DELETE" }, () => null),
  changeRole: (id, role) => member(`${base}/members/${encodeURIComponent(id)}/role`, { role }),
  setAccess: (id, active) => member(`${base}/members/${encodeURIComponent(id)}/access`, { active }),
};

/** The invitation pages are public: they have no private session screen to leave. */
export const joinCompany = (companyId: string): Promise<ClientResult<JoinCompanyResponse>> =>
  send(fetch, "/api/invitations/join", json("POST", { companyId }), parser(joinCompanyResponseSchema));
