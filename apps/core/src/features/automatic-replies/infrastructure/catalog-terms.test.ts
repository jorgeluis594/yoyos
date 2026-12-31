import { expect, test, vi } from "vitest";
import { findCatalogTerms } from "@core/src/features/automatic-replies/infrastructure/catalog-terms";
import { withTenantIsolation } from "@core/src/shared/infrastructure/persistance";

vi.mock("@core/src/shared/infrastructure/persistance", () => ({ prisma: {}, getCompanyId: () => "company", withTenantIsolation: vi.fn() }));

test("with the signal already aborted the catalog is not read, so no read is left without a handler", async () => {
  expect(await findCatalogTerms("company" as never, "un polo", AbortSignal.abort())).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(withTenantIsolation).not.toHaveBeenCalled();
});
