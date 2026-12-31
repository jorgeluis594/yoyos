import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { FeatureSwitchStore } from "@core/src/features/business-features/application/switch-feature";
import { automaticRepliesFeature, branchesFeature, defineFeature, declaredFeatures, inStoreSalesFeature, messagingConnectionFeature, whatsappHistoryFeature } from "@core/src/features/business-features/domain/feature";
import { runFeaturesCommand } from "@core/src/features/business-features/presentation/features-command";

const companyId = "7d3c2a9e-0f43-4c61-9f0e-2d1b8a5c6e11";
const testOnly = defineFeature("test_only");

function fakeStore(overrides: Partial<FeatureSwitchStore> = {}) {
  return {
    findCompany: vi.fn<FeatureSwitchStore["findCompany"]>(async () => ok({ name: "Kira Store", features: [] })),
    setFeature: vi.fn<FeatureSwitchStore["setFeature"]>(async () => ok({ companyName: "Kira Store", before: true })),
    ...overrides,
  };
}

async function run(args: string[], store: FeatureSwitchStore | null, declared = [testOnly]) {
  const output: string[] = [];
  const code = await runFeaturesCommand({ args, declared, store, print: (text) => output.push(text), fail: (text) => output.push(text) });
  return { code, output: output.join("\n") };
}

test("the command lists the declared features, and says when there are none", async () => {
  expect(declaredFeatures).toEqual([inStoreSalesFeature, branchesFeature, whatsappHistoryFeature, automaticRepliesFeature, messagingConnectionFeature]);
  expect(await run(["list", companyId], fakeStore(), [...declaredFeatures])).toMatchObject({ code: 0, output: expect.stringMatching(/automatic_replies.*(apagada|desactivada)/i) });
  expect(await run(["list", companyId], fakeStore(), [])).toEqual({ code: 0, output: "No hay funcionalidades declaradas." });
});

test("the command refuses an unknown feature and an unknown company", async () => {
  const store = fakeStore();
  expect(await run(["on", companyId, "nope"], store)).toEqual({ code: 1, output: "No existe esa funcionalidad. No se cambió nada." });
  expect(store.setFeature).not.toHaveBeenCalled();
  const missing = fakeStore({ findCompany: async () => ok(null), setFeature: async () => ok(null) });
  expect(await run(["on", companyId, "test_only"], missing)).toEqual({ code: 1, output: "No existe ese negocio. No se cambió nada." });
  expect((await run(["list", companyId], missing)).code).toBe(1);
  expect((await run(["on", "not-an-id", "test_only"], store)).code).toBe(2);
});

test("switching a feature to its current state reports nothing changed", async () => {
  expect(await run(["on", companyId, "test_only"], fakeStore())).toEqual({ code: 0, output: "Kira Store: test_only ya estaba activada. No se cambió nada." });
});

test("the command refuses to run without the administrator connection", async () => {
  expect(await run(["on", companyId, "test_only"], null)).toEqual({ code: 1, output: "Falta MIGRATION_DATABASE_URL. No se cambió nada." });
});
