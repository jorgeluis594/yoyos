import { z } from "zod";

export const accountInvitationsResponseSchema = z.object({
  email: z.string().min(1),
  currentCompanyName: z.string().min(1).nullable(),
  invitations: z.array(z.object({
    companyId: z.uuid(),
    companyName: z.string().min(1),
    role: z.enum(["admin", "seller", "warehouse_keeper"]),
  }).readonly()).readonly(),
}).readonly();

export const joinCompanyRequestSchema = z.object({ companyId: z.uuid() }).readonly();
export const joinCompanyResponseSchema = z.object({ joined: z.boolean() }).readonly();

export type AccountInvitationsResponse = z.infer<typeof accountInvitationsResponseSchema>;
export type JoinCompanyRequest = z.infer<typeof joinCompanyRequestSchema>;
export type JoinCompanyResponse = z.infer<typeof joinCompanyResponseSchema>;
