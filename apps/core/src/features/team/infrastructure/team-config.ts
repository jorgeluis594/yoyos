import { z } from "zod";

// Initial values from the technical design (section 2); both are adjustable through the environment.
const teamEnvSchema = z.object({
  TEAM_INVITATION_DAYS: z.coerce.number().int().positive().default(7),
  TEAM_INVITATION_EMAILS_PER_DAY: z.coerce.number().int().positive().default(20),
});

const parsed = teamEnvSchema.parse(Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== undefined && value !== "")));

export const teamConfig = { invitationDays: parsed.TEAM_INVITATION_DAYS, invitationEmailsPerDay: parsed.TEAM_INVITATION_EMAILS_PER_DAY } as const;
