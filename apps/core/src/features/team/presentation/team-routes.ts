import express, { type Response } from "express";
import { z } from "zod";
import { invitePersonRequestSchema, invitePersonResponseSchema, memberAccessRequestSchema, memberResponseSchema, memberRoleRequestSchema,
  resendInvitationRequestSchema, resendInvitationResponseSchema, teamResponseSchema } from "@shared/contracts/team";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, requireApiPermission, type PrivateLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { branchesFeature } from "@core/src/features/business-features/composition";
import { companyTeam } from "@core/src/features/team/composition";
import type { Invitation, InvitationId } from "@core/src/features/team/domain/invitation";
import type { Member } from "@core/src/features/team/domain/team-change";

export const teamRoutes = express.Router();
teamRoutes.use(requireApiPermission("team.manage"));

type Locals = Response<unknown, PrivateLocals>;

const accessOf = (response: Locals) => ({ companyId: response.locals.auth.company.id as CompanyId, userId: response.locals.auth.user.id as UserId });
const toInvitation = (invitation: Invitation) => ({ id: invitation.id, email: invitation.email, role: invitation.role, branchIds: invitation.branchIds, warehouseIds: invitation.warehouseIds, expiresAt: invitation.expiresAt.toISOString() });
const placesEnabled = (response: Locals) => response.locals.auth.features.includes(branchesFeature);
const toMember = (member: Member) => ({ id: member.id, name: member.name, email: member.email, role: member.role, active: member.active });

function send<S extends z.ZodType>(response: Locals, schema: S, body: unknown) {
  const output = schema.safeParse(body);
  return output.success ? response.json(output.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid team response");
}

function refusal(response: Locals, code: string) {
  switch (code) {
    case "INVALID_EMAIL": return apiError(response, 400, "INVALID_INPUT", "Invalid email");
    case "INVALID_INPUT": return apiError(response, 400, "INVALID_INPUT", "Invalid team request");
    case "PLACES_REQUIRED": return apiError(response, 400, "PLACES_REQUIRED", "Choose at least one place");
    case "PLACE_NOT_FOUND": return apiError(response, 404, "PLACE_NOT_FOUND", "Place not found");
    case "PERMISSION_DENIED": return apiError(response, 403, "PERMISSION_DENIED", "Permission denied");
    case "INVITATION_NOT_FOUND": return apiError(response, 404, "INVITATION_NOT_FOUND", "Invitation not found");
    case "MEMBER_NOT_FOUND": return apiError(response, 404, "MEMBER_NOT_FOUND", "Member not found");
    case "OWN_ACCESS": return apiError(response, 409, "OWN_ACCESS", "Nobody changes their own access");
    case "LAST_ADMINISTRATOR": return apiError(response, 409, "LAST_ADMINISTRATOR", "The business needs an active administrator");
    case "INVITATION_LIMIT_REACHED": return apiError(response, 429, "INVITATION_LIMIT_REACHED", "Daily invitation limit reached");
    default: return apiError(response, 503, "SERVICE_UNAVAILABLE", "Team unavailable");
  }
}

const invalid = (response: Locals) => apiError(response, 400, "INVALID_INPUT", "Invalid team request");
const invitationId = z.uuid();

teamRoutes.get("/", async (_request, response: Locals) => {
  const loaded = await companyTeam.load({ country: response.locals.auth.company.country, enabled: placesEnabled(response) }, accessOf(response));
  if (!loaded.success) return refusal(response, loaded.error.code);
  return send(response, teamResponseSchema, { ...loaded.data, invitations: loaded.data.invitations.map((invitation) => ({ ...toInvitation(invitation), expired: invitation.expired })) });
});

teamRoutes.post("/invitations", async (request, response: Locals) => {
  const input = invitePersonRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const result = await companyTeam.invite({ ...input.data, enabled: placesEnabled(response) }, accessOf(response));
  if (!result.success) return refusal(response, result.error.code);
  return send(response, invitePersonResponseSchema, result.data.status === "invited"
    ? { status: "invited", invitation: toInvitation(result.data.invitation), emailSent: result.data.emailSent }
    : { status: "already_in_team", member: toMember(result.data.member) });
});

teamRoutes.post("/invitations/:id/resend", async (request, response: Locals) => {
  const id = invitationId.safeParse(request.params.id);
  const input = resendInvitationRequestSchema.safeParse(request.body);
  if (!id.success || !input.success) return invalid(response);
  const result = await companyTeam.resend(id.data as InvitationId, input.data.language, accessOf(response));
  if (!result.success) return refusal(response, result.error.code);
  return send(response, resendInvitationResponseSchema, { invitation: toInvitation(result.data.invitation), emailSent: result.data.emailSent });
});

teamRoutes.delete("/invitations/:id", async (request, response: Locals) => {
  const id = invitationId.safeParse(request.params.id);
  if (!id.success) return invalid(response);
  const result = await companyTeam.cancel(id.data as InvitationId, accessOf(response));
  return result.success ? response.status(204).end() : refusal(response, result.error.code);
});

teamRoutes.put("/members/:id/role", async (request, response: Locals) => {
  const input = memberRoleRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const result = await companyTeam.changeAccess({ memberId: request.params.id as UserId, ...input.data, enabled: placesEnabled(response) }, accessOf(response));
  return result.success ? send(response, memberResponseSchema, { member: toMember(result.data.member) }) : refusal(response, result.error.code);
});

teamRoutes.put("/members/:id/access", async (request, response: Locals) => {
  const input = memberAccessRequestSchema.safeParse(request.body);
  if (!input.success) return invalid(response);
  const result = await companyTeam.setAccess(request.params.id as UserId, input.data.active, accessOf(response));
  return result.success ? send(response, memberResponseSchema, { member: toMember(result.data.member) }) : refusal(response, result.error.code);
});
