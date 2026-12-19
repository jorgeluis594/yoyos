import { err } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { applicationEventBus } from "@core/src/composition/event-bus";
import { createCompanyForUser, type CreateCompanyInput } from "@core/src/features/companies/application/create-company-for-user";
import { companyRepository } from "@core/src/features/companies/infrastructure/company-repository";
import "@core/src/features/companies/application/events";

/** Publishes `company_created` after the creation committed; the event bus requires the tenant context of the payload's company. A failure is logged and never fails the creation. */
export async function publishCompanyCreated(companyId: CompanyId) {
  let published: Awaited<ReturnType<ReturnType<typeof applicationEventBus>["publishEvent"]>>;
  try {
    published = await withTenantIsolation(companyId, () => applicationEventBus().publishEvent("company_created", { companyId }));
  } catch (cause) {
    log.error({ event: "company_created_publish_failed", companyId, errorCode: "EVENT_BUS_UNAVAILABLE", err: cause }, "company_created_publish_failed");
    return err({ code: "EVENT_BUS_UNAVAILABLE", message: "Unable to publish company_created" });
  }
  if (!published.success) log.error({ event: "company_created_publish_failed", companyId, errorCode: published.error.code, err: published.error }, "company_created_publish_failed");
  return published;
}

/** Registers the company of a verified account: creates it and links the user, then publishes `company_created`. */
export const registerCompany = (input: CreateCompanyInput) => createCompanyForUser(input, { ...companyRepository, publishCompanyCreated });
