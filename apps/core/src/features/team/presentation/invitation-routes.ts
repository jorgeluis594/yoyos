import express, { type Response } from "express";
import { accountInvitationsResponseSchema, joinCompanyRequestSchema, joinCompanyResponseSchema } from "@shared/contracts/invitations";
import type { CompanyId, UserId } from "@shared/identity";
import { apiError, type AuthenticatedLocals } from "@core/src/shared/infrastructure/api-auth-middleware";
import { readsBranches } from "@core/src/shared/presentation/reads-branches";
import { myInvitations } from "@core/src/features/team/composition";

/** Mounted after the access load and before the company requirement: the account that joins has none yet. */
export const invitationRoutes = express.Router();

type Locals = Response<unknown, AuthenticatedLocals>;

invitationRoutes.use((_request, response: Locals, next) => {
  const { status } = response.locals.auth;
  if (status === "verification_required") return apiError(response, 403, "EMAIL_VERIFICATION_REQUIRED", "Email verification required");
  if (status === "deactivated") return apiError(response, 403, "ACCESS_DEACTIVATED", "Access deactivated");
  return next();
});

const unavailable = (response: Locals) => apiError(response, 503, "SERVICE_UNAVAILABLE", "Invitations unavailable");

invitationRoutes.get("/", async (request, response: Locals) => {
  const listed = await myInvitations.list(response.locals.auth.user.id as UserId);
  if (!listed.success) return unavailable(response);
  // An installed app knows two roles and would fail to read every invitation with another one.
  const knowsRoles = readsBranches(request);
  const output = accountInvitationsResponseSchema.safeParse({ ...listed.data, invitations: listed.data.invitations.map((invitation) =>
    ({ ...invitation, role: !knowsRoles && invitation.role === "warehouse_keeper" ? "seller" : invitation.role })) });
  return output.success ? response.json(output.data) : apiError(response, 500, "INTERNAL_ERROR", "Invalid invitations");
});

invitationRoutes.post("/join", async (request, response: Locals) => {
  const input = joinCompanyRequestSchema.safeParse(request.body);
  if (!input.success) return apiError(response, 400, "INVALID_INPUT", "Invalid invitation");
  const result = await myInvitations.join(input.data.companyId as CompanyId, response.locals.auth.user.id as UserId);
  if (result.success) return response.json(joinCompanyResponseSchema.parse({ joined: result.data.joined }));
  switch (result.error.code) {
    case "INVITATION_UNAVAILABLE": return apiError(response, 409, "INVITATION_UNAVAILABLE", "This invitation is no longer available");
    case "ALREADY_IN_COMPANY": return apiError(response, 409, "ALREADY_IN_COMPANY", "The account already belongs to a business");
    default: return unavailable(response);
  }
});
