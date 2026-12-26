import { z } from "zod";
import { maxBranches } from "./branches";

export const teamRoleSchema = z.enum(["admin", "seller", "warehouse_keeper"]);
export const teamLanguageSchema = z.enum(["es", "pt"]);

/** The branches of a seller and the warehouses of an almacenero; both empty for an administrator. */
const placeIds = z.array(z.uuid()).max(maxBranches);
const memberPlaces = { branchIds: placeIds, warehouseIds: placeIds };
/** Not asked with branches and warehouses off. */
const requestedPlaces = { branchIds: placeIds.default([]), warehouseIds: placeIds.default([]) };

export const teamMemberSchema = z.object({ id: z.string().min(1), name: z.string(), email: z.string().min(1), role: teamRoleSchema, active: z.boolean() }).readonly();
export const teamInvitationSchema = z.object({ id: z.uuid(), email: z.string().min(1), role: teamRoleSchema, ...memberPlaces, expiresAt: z.iso.datetime() }).readonly();

export const teamResponseSchema = z.object({
  members: z.array(teamMemberSchema.unwrap().extend({ ...memberPlaces, isSelf: z.boolean(), hasAssistants: z.boolean() }).readonly()).readonly(),
  invitations: z.array(teamInvitationSchema.unwrap().extend({ expired: z.boolean() }).readonly()).readonly(),
  paymentReaderOffered: z.boolean(),
  /** What can be chosen, main branch first; null with branches and warehouses off. */
  places: z.object({
    branches: z.array(z.object({ id: z.uuid(), name: z.string(), isMain: z.boolean() })),
    warehouses: z.array(z.object({ id: z.uuid(), name: z.string() })),
  }).nullable(),
}).readonly();

/** The address is checked by core, which answers `INVALID_INPUT` for one that is not an email. */
export const invitePersonRequestSchema = z.object({ email: z.string().max(320), role: teamRoleSchema, language: teamLanguageSchema, ...requestedPlaces }).readonly();
export const invitePersonResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("invited"), invitation: teamInvitationSchema, emailSent: z.boolean() }),
  z.object({ status: z.literal("already_in_team"), member: teamMemberSchema }),
]);
export const resendInvitationRequestSchema = z.object({ language: teamLanguageSchema }).readonly();
export const resendInvitationResponseSchema = z.object({ invitation: teamInvitationSchema, emailSent: z.boolean() }).readonly();
export const memberRoleRequestSchema = z.object({ role: teamRoleSchema, ...requestedPlaces }).readonly();
export const memberAccessRequestSchema = z.object({ active: z.boolean() }).readonly();
export const memberResponseSchema = z.object({ member: teamMemberSchema }).readonly();

export type TeamRole = z.infer<typeof teamRoleSchema>;
export type TeamMember = z.infer<typeof teamResponseSchema>["members"][number];
export type TeamInvitation = z.infer<typeof teamResponseSchema>["invitations"][number];
export type TeamResponse = z.infer<typeof teamResponseSchema>;
export type TeamPlaceCatalog = NonNullable<TeamResponse["places"]>;
export type MemberAccessInput = z.infer<typeof memberRoleRequestSchema>;
export type InvitePersonRequest = z.infer<typeof invitePersonRequestSchema>;
export type InvitePersonResponse = z.infer<typeof invitePersonResponseSchema>;
export type ResendInvitationResponse = z.infer<typeof resendInvitationResponseSchema>;
