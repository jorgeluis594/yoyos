import { log } from "@core/src/shared/infrastructure/logger";
import { companyDtoSchema } from "@shared/contracts/registration";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { CompanyRegistrationRepository, CreateCompanyError } from "@core/src/features/companies/application/create-company-for-user";
import type { Company } from "@core/src/features/companies/domain/company";
import type { Result } from "@shared/result";

type CompanyReadError = Readonly<{ code: "INVALID_STORED_DATA" | "PERSISTENCE_UNAVAILABLE"; message: string }>;
const companyAccessRowSchema = z.object({ ...companyDtoSchema.unwrap().shape, features: z.array(z.string()) });

export const companyRepository = {
  /** The company and its switched-on features in one statement: it runs on every private request and assistant call. */
  async findCompanyAccess(companyId: string): Promise<Result<Readonly<{ company: Company; features: readonly string[] }> | null, CompanyReadError>> {
    try {
      const rows = await withTenantIsolation(companyId, async () => await prisma.$queryRaw<unknown[]>(Prisma.sql`
        SELECT c.id, c.name, c.country,
          ARRAY(SELECT f.feature FROM "BusinessFeature" f WHERE f."companyId" = c.id ORDER BY f.feature) AS features
        FROM "Company" c WHERE c.id = ${companyId}::uuid`));
      if (!rows[0]) return ok(null);
      const parsed = companyAccessRowSchema.safeParse(rows[0]);
      if (!parsed.success) return err({ code: "INVALID_STORED_DATA", message: "Invalid stored company" });
      const { features, id, name, country } = parsed.data;
      return ok({ company: { id, name, country }, features });
    } catch (cause) {
      log.error({ event: "unable_to_load_linked_company", err: cause }, "unable_to_load_linked_company");
      return err({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to load company" });
    }
  },
  async findLink(userId: string) {
    try {
      const user = await systemPrisma.user.findUnique({ where: { id: userId }, select: { emailVerified: true, companyId: true } });
      if (!user) return ok({ status: "user_missing" as const });
      if (!user.emailVerified) return ok({ status: "verification_required" as const });
      return ok(user.companyId ? { status: "linked" as const, companyId: user.companyId } : { status: "unlinked" as const });
    } catch (cause) {
      log.error({ event: "unable_to_read_company_link", err: cause }, "unable_to_read_company_link");
      return err<CreateCompanyError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to read company link" });
    }
  },
  async createAndLink({ userId, name, country }: Parameters<CompanyRegistrationRepository["createAndLink"]>[0]) {
    const companyId = crypto.randomUUID();
    const alreadyLinked = new Error("Company was linked concurrently");
    try {
      await systemPrisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('app.company_id', ${companyId}, true)`;
        await tx.company.create({ data: { id: companyId, name, country } });
        const linked = await tx.user.updateMany({ where: { id: userId, companyId: null }, data: { companyId, companyRole: "admin" } });
        if (linked.count !== 1) throw alreadyLinked;
      });
      return ok({ status: "created" as const, companyId });
    } catch (cause) {
      if (cause === alreadyLinked) return ok({ status: "link_changed" as const });
      log.error({ event: "unable_to_create_company", err: cause }, "unable_to_create_company");
      return err<CreateCompanyError>({ code: "PERSISTENCE_UNAVAILABLE", message: "Unable to create company" });
    }
  },
} satisfies CompanyRegistrationRepository & Record<"findCompanyAccess", unknown>;
