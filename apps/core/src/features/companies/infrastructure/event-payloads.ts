import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import type { Result } from "@shared/result";
import type { EventBusError } from "@core/src/shared/events/application/contracts";
import type { CompanyCreated } from "@core/src/features/companies/application/events";

const companyCreatedSchema = z.strictObject({ companyId: z.uuid() });

export function parseCompanyCreated(input: unknown): Result<CompanyCreated, EventBusError> {
  const parsed = companyCreatedSchema.safeParse(input);
  return parsed.success
    ? ok({ companyId: parsed.data.companyId as CompanyId })
    : err({ code: "INVALID_EVENT", message: "Invalid company created payload" });
}
