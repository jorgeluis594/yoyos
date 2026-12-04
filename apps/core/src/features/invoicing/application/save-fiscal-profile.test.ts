import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { type FiscalProfileInput, type SealedToken, type ValidFiscalProfile } from "@core/src/features/invoicing/domain/fiscal-profile";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/receipt-rules";
import { fakeRules } from "@core/src/features/invoicing/application/receipt-test-support";
import { getFiscalProfile } from "@core/src/features/invoicing/application/get-fiscal-profile";
import { saveFiscalProfile, type SaveFiscalProfileDeps, type SaveFiscalProfileInput } from "@core/src/features/invoicing/application/save-fiscal-profile";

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
  series: { consumer: { series: "B001", nextNumber: "124" }, business: { series: "F001", nextNumber: "1" } }, token: { kind: "replace", value: "factpro-token" }, ...overrides });

/** An in-memory company: one profile row and the series already used by attempts. */
function setup(initial: { saved?: ValidFiscalProfile; sealed?: SealedToken; lastUsed?: Record<string, number> } = {}) {
  const store = { profile: initial.saved ?? null as ValidFiscalProfile | null, sealed: initial.sealed ?? null as SealedToken | null, writes: 0 };
  const sealToken = vi.fn((token: string) => ok(new TextEncoder().encode(`sealed:${token}`) as SealedToken));
  const deps: SaveFiscalProfileDeps = {
    countryOf: (country) => country === "PE" ? { parseFiscalProfile } : null,
    transaction: async <T, E extends { message: string }>(_: string, work: () => Promise<Result<T, E>>) => work(),
    lockFiscalProfile: async () => ok(store.profile ? { tokenSaved: store.sealed !== null } : null),
    findLastUsedNumber: async (series) => ok(initial.lastUsed?.[series] ?? null),
    saveFiscalProfile: async (profile, token) => {
      store.profile = profile; store.writes += 1;
      if (token.kind === "replace") store.sealed = token.sealed;
      return ok(null);
    },
    sealToken: (token) => sealToken(token),
    now: () => new Date("2026-12-01T12:00:00Z"),
  };
  return { store, deps, sealToken };
}

describe("saveFiscalProfile", () => {
  test("saves a complete profile and seals the token", async () => {
    const { store, deps } = setup();
    const saved = await saveFiscalProfile(access, input(), deps);
    expect(saved).toMatchObject({ success: true, data: { issuer: { taxId: "20601234567" }, series: { consumer: { series: "B001", nextNumber: 124 } }, tokenSaved: true } });
    expect(store.profile?.series.business).toEqual({ series: "F001", nextNumber: 1 });
    expect(new TextDecoder().decode(store.sealed ?? new Uint8Array())).toBe("sealed:factpro-token");
  });

  test("keeps the saved token when the token field is empty", async () => {
    const sealed = new TextEncoder().encode("sealed:old") as SealedToken;
    const parsed = parseFiscalProfile({ issuer, series: input().series });
    if (!parsed.success) throw new Error("fixture");
    const { store, deps, sealToken } = setup({ saved: parsed.data, sealed });
    const saved = await saveFiscalProfile(access, input({ token: { kind: "keep" }, issuer: { ...issuer, legalName: "Otro nombre SAC" } }), deps);
    expect(saved.success).toBe(true);
    expect(sealToken).not.toHaveBeenCalled();
    expect(store.sealed).toBe(sealed);
    expect(store.profile?.issuer.legalName).toBe("Otro nombre SAC");
  });

  test("refuses an empty token when none is saved", async () => {
    const { store, deps } = setup();
    expect(await saveFiscalProfile(access, input({ token: { kind: "keep" } }), deps)).toMatchObject({ success: false, error: { code: "TOKEN_REQUIRED" } });
    expect(await saveFiscalProfile(access, input({ token: { kind: "replace", value: "  " } }), deps))
      .toMatchObject({ success: false, error: { code: "INVALID_FISCAL_PROFILE", issues: [{ field: "token", rule: "required" }] } });
    expect(store.writes).toBe(0);
  });

  test("refuses B001 next 100 after B001-125 was used", async () => {
    const { store, deps } = setup({ lastUsed: { B001: 125 } });
    const refused = await saveFiscalProfile(access, input({ series: { consumer: { series: "B001", nextNumber: "100" }, business: { series: "F001", nextNumber: "1" } } }), deps);
    expect(refused).toMatchObject({ success: false, error: { code: "INVALID_FISCAL_PROFILE", issues: [{ field: "series.consumer.nextNumber", rule: "not_above_last_used", lastUsed: 125 }] } });
    expect(store.writes).toBe(0);
  });

  test("refuses invalid fields before sealing or touching storage", async () => {
    const { store, deps, sealToken } = setup();
    const refused = await saveFiscalProfile(access, input({ issuer: { ...issuer, taxId: "123" } }), deps);
    expect(refused).toMatchObject({ success: false, error: { code: "INVALID_FISCAL_PROFILE", issues: [{ field: "issuer.taxId", rule: "format" }] } });
    expect(sealToken).not.toHaveBeenCalled();
    expect(store.writes).toBe(0);
  });

  test("saving the same profile twice leaves one profile", async () => {
    const { store, deps } = setup();
    expect((await saveFiscalProfile(access, input(), deps)).success).toBe(true);
    expect((await saveFiscalProfile(access, input({ token: { kind: "keep" } }), deps)).success).toBe(true);
    expect(store.profile?.series.consumer.nextNumber).toBe(124);
    expect(store.writes).toBe(2);
  });

  test("answers INVOICING_UNAVAILABLE for a company outside Peru and calls nothing", async () => {
    const { store, deps, sealToken } = setup();
    expect(await saveFiscalProfile({ ...access, country: "CO" }, input(), deps)).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
    expect(sealToken).not.toHaveBeenCalled();
    expect(store.writes).toBe(0);
  });

  test("answers TOKEN_SEAL_UNAVAILABLE and persistence failures as they are", async () => {
    const { deps } = setup();
    expect(await saveFiscalProfile(access, input(), { ...deps, sealToken: () => err({ code: "TOKEN_SEAL_UNAVAILABLE", message: "key" }) }))
      .toMatchObject({ success: false, error: { code: "TOKEN_SEAL_UNAVAILABLE" } });
    expect(await saveFiscalProfile(access, input(), { ...deps, lockFiscalProfile: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }) }))
      .toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  });
});

describe("getFiscalProfile", () => {
  test("answers the profile, null when never configured, and INVOICING_UNAVAILABLE outside Peru", async () => {
    const parsed = parseFiscalProfile({ issuer, series: input().series });
    if (!parsed.success) throw new Error("fixture");
    const view = { ...parsed.data, tokenSaved: true as const };
    const countryOf = (country: string) => country === "PE" ? fakeRules : null;
    expect(await getFiscalProfile(access, { countryOf, findFiscalProfile: async () => ok(view) })).toEqual({ success: true, data: view });
    expect(await getFiscalProfile(access, { countryOf, findFiscalProfile: async () => ok(null) })).toEqual({ success: true, data: null });
    const findFiscalProfile = vi.fn();
    expect(await getFiscalProfile({ ...access, country: "CO" }, { countryOf, findFiscalProfile })).toMatchObject({ success: false, error: { code: "INVOICING_UNAVAILABLE" } });
    expect(findFiscalProfile).not.toHaveBeenCalled();
  });
});
