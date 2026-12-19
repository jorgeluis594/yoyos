import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { type FiscalProfileInput, type SealedToken, type ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import { fakeRules } from "@core/src/features/invoicing/application/sale-document-test-support";
import { getFiscalProfile } from "@core/src/features/invoicing/application/get-fiscal-profile";
import { saveFiscalProfile, type SaveFiscalProfileDeps, type SaveFiscalProfileInput } from "@core/src/features/invoicing/application/save-fiscal-profile";
import type { OnboardingFailure, ProviderOnboarding, ProviderSetup, SetupStep } from "@core/src/features/invoicing/application/provider-onboarding";
import type { TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";

/** A stand-in for a country's rules: it refuses a tax id shorter than 5 characters and otherwise only reshapes the typed texts. */
const parseFiscalProfile: InvoicingCountryRules["parseFiscalProfile"] = (value) => {
  const { issuer, series } = value as FiscalProfileInput;
  if (issuer.taxId.length < 5) return err({ code: "INVALID_FISCAL_PROFILE", message: "Invalid fiscal profile", issues: [{ field: "issuer.taxId", rule: "format" }] });
  const numbered = (kind: "consumer" | "business") => ({ series: series[kind].series as never, nextNumber: Number(series[kind].nextNumber) as never });
  return ok({ issuer: { ...issuer, tradeName: issuer.tradeName || null } as unknown as ValidFiscalProfile["issuer"], series: { consumer: numbered("consumer"), business: numbered("business") } });
};

const access = { companyId: "company-1", userId: "user-1", country: "PE" };
const issuer = { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" };
const input = (overrides: Partial<SaveFiscalProfileInput> = {}): SaveFiscalProfileInput => ({ issuer,
  series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } }, ...overrides });
const sealedOf = (text: string) => new TextEncoder().encode(`sealed:${text}`) as SealedToken;
const failure = (reason: OnboardingFailure["reason"]) => err({ code: "ONBOARDING_FAILED" as const, reason, message: "refused" });

/** An in-memory company and provider: the profile row, the recorded setup steps and what the provider was asked to do. */
function setup(initial: { saved?: ValidFiscalProfile; setup?: Partial<ProviderSetup>; lastUsed?: Record<string, number> } = {}) {
  const store = {
    profile: initial.saved ?? null as ValidFiscalProfile | null, writes: 0,
    setup: { token: null, dataSent: false, establishmentCreated: false, seriesCreated: { consumer: false, business: false }, ...initial.setup } as ProviderSetup,
    steps: [] as SetupStep[],
  };
  const calls: string[] = [];
  const failing = new Map<string, OnboardingFailure["reason"]>();
  const attempt = <T>(name: string, value: T) => { calls.push(name); const reason = failing.get(name); return reason ? failure(reason) : ok(value); };
  const onboarding: ProviderOnboarding = {
    createCompany: async () => attempt("company", sealedOf("company-token")),
    updateCompany: async () => attempt("data", null),
    createEstablishment: async () => attempt("establishment", null),
    createSeries: async (_token, _issuer, entry) => attempt(`series:${entry.kind}:${entry.series}`, null),
  };
  const deps: SaveFiscalProfileDeps = {
    countryOf: (country) => country === "PE" ? { parseFiscalProfile } : null,
    transaction: async <T, E extends { message: string }>(_: string, work: () => Promise<Result<T, E>>) => work(),
    lockFiscalProfile: async () => ok(null),
    findLastUsedNumber: async (series) => ok(initial.lastUsed?.[series] ?? null),
    saveFiscalProfile: async (profile) => {
      const previous = store.profile;
      for (const kind of ["consumer", "business"] as TaxDocumentKind[]) if (previous && previous.series[kind].series !== profile.series[kind].series) store.setup = { ...store.setup, seriesCreated: { ...store.setup.seriesCreated, [kind]: false } };
      store.profile = profile; store.writes += 1;
      return ok(null);
    },
    findProviderSetup: async () => ok(store.setup),
    recordSetupStep: async (step) => {
      store.steps.push(step);
      if (step.kind === "company") store.setup = { ...store.setup, token: step.token };
      if (step.kind === "data") store.setup = { ...store.setup, dataSent: true };
      if (step.kind === "establishment") store.setup = { ...store.setup, establishmentCreated: true };
      if (step.kind === "series") store.setup = { ...store.setup, seriesCreated: { ...store.setup.seriesCreated, [step.documentKind]: true } };
      return ok(null);
    },
    onboarding,
    now: () => new Date("2026-12-01T12:00:00Z"),
  };
  return { store, deps, calls, failing };
}

describe("saveFiscalProfile", () => {
  test("the first save stores the profile, then creates the company, updates it, creates the establishment and both series, in that order", async () => {
    const { store, deps, calls } = setup();
    const saved = await saveFiscalProfile(access, input(), deps);
    expect(saved).toMatchObject({ success: true, data: { issuer: { taxId: "20601234567" }, series: { consumer: { series: "B001", nextNumber: 124 } }, connected: true } });
    expect(store.profile?.series.business).toEqual({ series: "F001", nextNumber: 1 });
    expect(calls).toEqual(["company", "data", "establishment", "series:consumer:B001", "series:business:F001"]);
    expect(new TextDecoder().decode(store.setup.token ?? new Uint8Array())).toBe("sealed:company-token");
    expect(store.steps.map((step) => step.kind)).toEqual(["company", "data", "establishment", "series", "series"]);
  });

  test("a failure in the middle keeps the profile and the finished steps; the next save retries only what is missing", async () => {
    const { store, deps, calls, failing } = setup();
    failing.set("establishment", "unavailable");
    const first = await saveFiscalProfile(access, input(), deps);
    expect(first).toMatchObject({ success: false, error: { code: "PROVIDER_SETUP_FAILED", reason: "unavailable" } });
    expect(store.profile?.issuer.legalName).toBe("Kira Store SAC");
    expect(store.steps.map((step) => step.kind)).toEqual(["company", "data"]);
    failing.clear(); calls.length = 0;
    const retry = await saveFiscalProfile(access, input(), deps);
    expect(retry).toMatchObject({ success: true, data: { connected: true } });
    expect(calls).toEqual(["establishment", "series:consumer:B001", "series:business:F001"]);
  });

  test("a failure creating the company stores the profile and no step", async () => {
    const { store, deps, failing } = setup();
    failing.set("company", "unavailable");
    expect(await saveFiscalProfile(access, input(), deps)).toMatchObject({ success: false, error: { code: "PROVIDER_SETUP_FAILED", reason: "unavailable" } });
    expect(store.profile).not.toBeNull();
    expect(store.steps).toEqual([]);
  });

  test("a failure to read or record the setup after the commit is a setup failure, never a lost save", async () => {
    const { store, deps } = setup();
    const lost = await saveFiscalProfile(access, input(), { ...deps, findProviderSetup: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(lost).toMatchObject({ success: false, error: { code: "PROVIDER_SETUP_FAILED", reason: "unavailable" } });
    expect(store.profile).not.toBeNull();
    const unrecorded = await saveFiscalProfile(access, input(), { ...deps, recordSetupStep: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) });
    expect(unrecorded).toMatchObject({ success: false, error: { code: "PROVIDER_SETUP_FAILED", reason: "unavailable" } });
  });

  test("a tax id that already has a company is a clear failure, never a link to the existing one", async () => {
    const { store, deps, calls, failing } = setup();
    failing.set("company", "already_registered");
    expect(await saveFiscalProfile(access, input(), deps)).toMatchObject({ success: false, error: { code: "PROVIDER_SETUP_FAILED", reason: "already_registered" } });
    expect(store.profile).not.toBeNull();
    expect(calls).toEqual(["company"]);
  });

  test("a connected business makes no provider call when it saves the same series again", async () => {
    const { deps, calls } = setup();
    await saveFiscalProfile(access, input(), deps);
    calls.length = 0;
    expect(await saveFiscalProfile(access, input({ issuer: { ...issuer, legalName: "Otro nombre SAC" } }), deps)).toMatchObject({ success: true, data: { connected: true } });
    expect(calls).toEqual([]);
  });

  test("a changed series is created at the provider; the other and the rest of the setup are left alone", async () => {
    const { store, deps, calls } = setup();
    await saveFiscalProfile(access, input(), deps);
    calls.length = 0;
    const changed = await saveFiscalProfile(access, input({ series: { consumer: { series: "B002", nextNumber: "1" }, business: { series: "F001", nextNumber: "1" } } }), deps);
    expect(changed.success).toBe(true);
    expect(calls).toEqual(["series:consumer:B002"]);
    expect(store.profile?.series.consumer.series).toBe("B002");
  });

  test("a failed series creation is retried by the next save", async () => {
    const { deps, calls, failing } = setup();
    await saveFiscalProfile(access, input(), deps);
    failing.set("series:business:F002", "unavailable"); calls.length = 0;
    const next = input({ series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F002", nextNumber: "1" } } });
    expect((await saveFiscalProfile(access, next, deps)).success).toBe(false);
    failing.clear(); calls.length = 0;
    expect((await saveFiscalProfile(access, next, deps)).success).toBe(true);
    expect(calls).toEqual(["series:business:F002"]);
  });

  test("refuses B001 next 100 after B001-125 was used, before any write or provider call", async () => {
    const { store, deps, calls } = setup({ lastUsed: { B001: 125 } });
    const refused = await saveFiscalProfile(access, input({ series: { consumer: { series: "B001", nextNumber: "100" }, business: { series: "F001", nextNumber: "1" } } }), deps);
    expect(refused).toMatchObject({ success: false, error: { code: "INVALID_FISCAL_PROFILE", issues: [{ field: "series.consumer.nextNumber", rule: "not_above_last_used", lastUsed: 125 }] } });
    expect(store.writes).toBe(0);
    expect(calls).toEqual([]);
  });

  test("refuses invalid fields before touching storage or the provider", async () => {
    const { store, deps, calls } = setup();
    const refused = await saveFiscalProfile(access, input({ issuer: { ...issuer, taxId: "123" } }), deps);
    expect(refused).toMatchObject({ success: false, error: { code: "INVALID_FISCAL_PROFILE", issues: [{ field: "issuer.taxId", rule: "format" }] } });
    expect(store.writes).toBe(0);
    expect(calls).toEqual([]);
  });

  test("answers INVOICING_UNAVAILABLE for a company outside Peru and calls nothing", async () => {
    const { store, deps, calls } = setup();
    expect(await saveFiscalProfile({ ...access, country: "CO" }, input(), deps)).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
    expect(calls).toEqual([]);
    expect(store.writes).toBe(0);
  });

  test("answers persistence failures as they are, before the provider is called", async () => {
    const { deps, calls } = setup();
    expect(await saveFiscalProfile(access, input(), { ...deps, lockFiscalProfile: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) }))
      .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(calls).toEqual([]);
  });
});

describe("getFiscalProfile", () => {
  test("answers the profile, null when never configured, and INVOICING_UNAVAILABLE outside Peru", async () => {
    const parsed = parseFiscalProfile({ issuer, series: input().series });
    if (!parsed.success) throw new Error("fixture");
    const view = { ...parsed.data, connected: true };
    const countryOf = (country: string) => country === "PE" ? fakeRules : null;
    expect(await getFiscalProfile(access, { countryOf, findFiscalProfile: async () => ok(view) })).toEqual({ success: true, data: view });
    expect(await getFiscalProfile(access, { countryOf, findFiscalProfile: async () => ok(null) })).toEqual({ success: true, data: null });
    const findFiscalProfile = vi.fn();
    expect(await getFiscalProfile({ ...access, country: "CO" }, { countryOf, findFiscalProfile })).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
    expect(findFiscalProfile).not.toHaveBeenCalled();
  });
});
