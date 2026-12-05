import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { SocialAccountImportRequested } from "@core/src/features/social-publications/application/events";
import type { SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";

const importRequestedSchema = z.strictObject({ companyId: z.uuid(), connectionId: z.uuid() });

export function parseSocialAccountImportRequested(input: unknown): Result<SocialAccountImportRequested, EventBusError> {
  const parsed = importRequestedSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId as CompanyId, connectionId: parsed.data.connectionId as SocialAccountConnectionId })
    : err({ code: "INVALID_EVENT", message: "Invalid social account import requested payload" });
}
