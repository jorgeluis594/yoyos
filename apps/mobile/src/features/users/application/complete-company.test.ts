import { err, ok } from "@shared/functional";
import { completeCompany } from "./complete-company";

const companyId = "6f1c1f0e-3b7a-4e8e-9c55-1f3a8f0a0001";
const ready = {
  status: "ready" as const,
  user: { id: "user-1", name: "Ana", companyId },
  company: { id: companyId, name: "Kira Store", country: "PE" as const },
};
const draft = { name: "  Kira Store  ", country: "PE" as const };

test("completing a company creates it with the trimmed name and returns the reloaded ready access", async () => {
  const sent: unknown[] = [];
  const result = await completeCompany(draft, {
    createCompany: async (input) => { sent.push(input); return ok({ companyId }); },
    readAccess: async () => ok(ready),
  });
  expect(sent).toEqual([{ name: "Kira Store", country: "PE" }]);
  expect(result).toEqual(ok(ready));
});

test("an invalid company is reported as an interrupted setup at the create step without reloading access", async () => {
  let creates = 0;
  let reads = 0;
  const result = await completeCompany({ name: "   ", country: "PE" }, {
    createCompany: async () => { creates++; return ok({ companyId }); },
    readAccess: async () => { reads++; return ok(ready); },
  });
  expect(result).toEqual(err({
    code: "COMPANY_SETUP_INTERRUPTED",
    message: "Unable to create company",
    step: "create",
    cause: { code: "INVALID_COMPANY", message: "Company name or country is invalid" },
  }));
  expect([creates, reads]).toEqual([0, 0]);
});

test("a server failure while creating the company is reported at the create step with its cause", async () => {
  const failure = { code: "NETWORK_ERROR" as const, message: "offline" };
  let reads = 0;
  const result = await completeCompany(draft, {
    createCompany: async () => err(failure),
    readAccess: async () => { reads++; return ok(ready); },
  });
  expect(result).toEqual(err({ code: "COMPANY_SETUP_INTERRUPTED", message: "Unable to create company", step: "create", cause: failure }));
  expect(reads).toBe(0);
});

test("a failure reloading access after creating the company is reported at the reload step with its cause", async () => {
  const failure = { code: "SERVER_ERROR" as const, message: "boom" };
  const result = await completeCompany(draft, {
    createCompany: async () => ok({ companyId }),
    readAccess: async () => err(failure),
  });
  expect(result).toEqual(err({ code: "COMPANY_SETUP_INTERRUPTED", message: "Unable to reload access", step: "reload", cause: failure }));
});

const inconsistent = err({
  code: "COMPANY_SETUP_INTERRUPTED",
  message: "Company access is inconsistent",
  step: "reload",
  cause: { code: "INVALID_RESPONSE", message: "Company does not match current access" },
});

test("access that still requires a company after creation is rejected as inconsistent", async () => {
  const pending = { status: "company_required" as const, user: { id: "user-1", name: "Ana", companyId: null }, company: null };
  const result = await completeCompany(draft, { createCompany: async () => ok({ companyId }), readAccess: async () => ok(pending) });
  expect(result).toEqual(inconsistent);
});

test("ready access for a different company than the created one is rejected as inconsistent", async () => {
  const otherId = "6f1c1f0e-3b7a-4e8e-9c55-1f3a8f0a0002";
  const other = { ...ready, user: { ...ready.user, companyId: otherId }, company: { ...ready.company, id: otherId } };
  const result = await completeCompany(draft, { createCompany: async () => ok({ companyId }), readAccess: async () => ok(other) });
  expect(result).toEqual(inconsistent);
});
