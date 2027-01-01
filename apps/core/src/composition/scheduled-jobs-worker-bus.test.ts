import { afterEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { BlockedKeysReader } from "@core/src/shared/events/application/contracts";

const { providerPublish, created } = vi.hoisted(() => ({ providerPublish: vi.fn(), created: vi.fn() }));
vi.mock("@core/src/shared/events/infrastructure/pg-boss-provider", () => ({ createPgBossProvider: (options: { consume: boolean }) => { created(options); return { publish: providerPublish }; } }));
vi.mock("@core/src/composition/event-handlers", () => ({ eventHandlersWith: () => ({}) }));
// The real job reads connected accounts from the database; this stand-in only calls the publisher it is given, as the real one does per account.
vi.mock("@core/src/features/social-publications/import-composition", () => ({
  requestSocialAccountImportsJob: (publish: (name: "social_account_import_requested", payload: unknown) => Promise<unknown>) => async () => {
    await publish("social_account_import_requested", { companyId: "company-a", connectionId: "connection-a" });
    return ok(undefined);
  },
}));

import { workerEventBus } from "@core/src/composition/event-bus";
import { scheduledJobs } from "@core/src/composition/scheduled-jobs";

const noBlockedKeys: BlockedKeysReader = { listBlockedKeys: async () => ok([]) };

afterEach(() => { delete (globalThis as { __yoyosEvents?: unknown }).__yoyosEvents; created.mockClear(); providerPublish.mockReset(); });

test("the daily social account import job publishes through the provider the worker started, not through a second one", async () => {
  providerPublish.mockResolvedValue(ok(undefined));
  workerEventBus();
  const job = scheduledJobs(7, { reader: noBlockedKeys, handlerIds: [] }, async () => ok(undefined)).find((candidate) => candidate.name === "request-social-account-imports")!;
  expect(await job.handler({} as never)).toEqual(ok(undefined));
  expect(providerPublish).toHaveBeenCalledWith("social_account_import_requested", { companyId: "company-a", connectionId: "connection-a" }, expect.anything());
  expect(created).toHaveBeenCalledOnce();
  expect(created).toHaveBeenCalledWith(expect.objectContaining({ consume: true }));
});
