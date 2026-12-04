import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { createCompanyForUser, type CompanyLink, type CompanyRegistrationRepository } from "@core/src/features/companies/application/create-company-for-user";

const input = { userId: "u1", name: "Kira", country: "PE" } as const;

/** A repository whose first link read is unlinked, whose creation loses the race and whose second read is `winner`. */
function losing(winner: ReturnType<CompanyRegistrationRepository["findLink"]>): CompanyRegistrationRepository {
  let reads = 0;
  return {
    findLink: async () => (++reads === 1 ? ok<CompanyLink>({ status: "unlinked" }) : winner),
    createAndLink: async () => ok({ status: "link_changed" as const }),
  };
}

describe("a company creation that loses the race to another request", () => {
  test("answers the company the winner linked, without claiming to have created it", async () => {
    expect(await createCompanyForUser(input, losing(Promise.resolve(ok({ status: "linked" as const, companyId: "c9" })))))
      .toEqual({ success: true, data: { companyId: "c9", created: false } });
  });

  test("reports a user deleted meanwhile, an unverified one and a lost link with their exact errors", async () => {
    expect(await createCompanyForUser(input, losing(Promise.resolve(ok({ status: "user_missing" as const })))))
      .toEqual({ success: false, error: { code: "USER_NOT_FOUND", message: "User no longer exists" } });
    expect(await createCompanyForUser(input, losing(Promise.resolve(ok({ status: "verification_required" as const })))))
      .toEqual({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED", message: "Email verification required" } });
    expect(await createCompanyForUser(input, losing(Promise.resolve(ok({ status: "unlinked" as const })))))
      .toEqual({ success: false, error: { code: "INVALID_STORED_DATA", message: "Company link was lost" } });
  });

  test("passes on a failure to read the winner", async () => {
    const failure = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
    expect(await createCompanyForUser(input, losing(Promise.resolve(err(failure))))).toEqual({ success: false, error: failure });
  });
});

describe("a company creation that starts from a bad link", () => {
  const repository = (link: CompanyLink): CompanyRegistrationRepository => ({
    findLink: async () => ok(link), createAndLink: async () => { throw new Error("must not create"); } });

  test("names the missing user and the missing verification", async () => {
    expect(await createCompanyForUser(input, repository({ status: "user_missing" }))).toEqual({ success: false, error: { code: "USER_NOT_FOUND", message: "User no longer exists" } });
    expect(await createCompanyForUser(input, repository({ status: "verification_required" })))
      .toEqual({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED", message: "Email verification required" } });
  });

  test("accepts names of exactly one and one hundred and twenty characters but not zero or one hundred and twenty one", async () => {
    const created: CompanyRegistrationRepository = { findLink: async () => ok({ status: "unlinked" }), createAndLink: async ({ name }) => ok({ status: "created", companyId: `c-${name.length}` }) };
    expect(await createCompanyForUser({ ...input, name: "x" }, created)).toEqual({ success: true, data: { companyId: "c-1", created: true } });
    expect(await createCompanyForUser({ ...input, name: "x".repeat(120) }, created)).toEqual({ success: true, data: { companyId: "c-120", created: true } });
    for (const name of ["", " ", "x".repeat(121)]) {
      expect(await createCompanyForUser({ ...input, name }, created)).toEqual({ success: false, error: { code: "INVALID_COMPANY", message: "Company name or country is invalid" } });
    }
  });
});
