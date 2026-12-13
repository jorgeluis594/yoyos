import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import {
  assignPrivateStoreTheme, type AssignPrivateStoreThemeDependencies, type AssignPrivateStoreThemeError,
} from "@core/src/features/store-appearance/application/assign-private-store-theme";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";

const parsed = parseCompanyId("6f1c5a7e-3b2d-4e8a-9c10-1a2b3c4d5e6f");
if (!parsed.success) throw new Error("fixture");
const access = { companyId: parsed.data };

function dependencies(overrides: Partial<AssignPrivateStoreThemeDependencies> = {}): AssignPrivateStoreThemeDependencies {
  return {
    transaction: async (_company, work) => work(),
    companyExists: async () => ok(true),
    findPrivateThemeForUpdate: async () => ok(null),
    savePrivateTheme: async () => ok(null),
    ...overrides,
  };
}

describe("assignPrivateStoreTheme", () => {
  test("assigns a private theme to a company without an appearance row", async () => {
    const savePrivateTheme = vi.fn<AssignPrivateStoreThemeDependencies["savePrivateTheme"]>(async () => ok(null));
    expect(await assignPrivateStoreTheme({ privateTheme: "rosa" }, access, dependencies({ savePrivateTheme }))).toEqual(ok({ change: "assigned" }));
    expect(savePrivateTheme).toHaveBeenCalledExactlyOnceWith(access.companyId, "rosa");
  });

  test("reports unchanged and writes nothing when the same theme is assigned again", async () => {
    const savePrivateTheme = vi.fn<AssignPrivateStoreThemeDependencies["savePrivateTheme"]>(async () => ok(null));
    const result = await assignPrivateStoreTheme({ privateTheme: "rosa" }, access,
      dependencies({ findPrivateThemeForUpdate: async () => ok({ customThemeId: "rosa" }), savePrivateTheme }));
    expect(result).toEqual(ok({ change: "unchanged" }));
    expect(savePrivateTheme).not.toHaveBeenCalled();
  });

  test("reports unchanged when removing from a company that has no row or no private theme", async () => {
    const savePrivateTheme = vi.fn<AssignPrivateStoreThemeDependencies["savePrivateTheme"]>(async () => ok(null));
    expect(await assignPrivateStoreTheme({ privateTheme: null }, access, dependencies({ savePrivateTheme }))).toEqual(ok({ change: "unchanged" }));
    expect(await assignPrivateStoreTheme({ privateTheme: null }, access,
      dependencies({ findPrivateThemeForUpdate: async () => ok({ customThemeId: null }), savePrivateTheme }))).toEqual(ok({ change: "unchanged" }));
    expect(savePrivateTheme).not.toHaveBeenCalled();
  });

  test("removes the private theme with null", async () => {
    const savePrivateTheme = vi.fn<AssignPrivateStoreThemeDependencies["savePrivateTheme"]>(async () => ok(null));
    const result = await assignPrivateStoreTheme({ privateTheme: null }, access,
      dependencies({ findPrivateThemeForUpdate: async () => ok({ customThemeId: "rosa" }), savePrivateTheme }));
    expect(result).toEqual(ok({ change: "removed" }));
    expect(savePrivateTheme).toHaveBeenCalledExactlyOnceWith(access.companyId, null);
  });

  test("stops with COMPANY_NOT_FOUND for an unknown company without reading or writing the row", async () => {
    const findPrivateThemeForUpdate = vi.fn<AssignPrivateStoreThemeDependencies["findPrivateThemeForUpdate"]>(async () => ok(null));
    const savePrivateTheme = vi.fn<AssignPrivateStoreThemeDependencies["savePrivateTheme"]>(async () => ok(null));
    const result = await assignPrivateStoreTheme({ privateTheme: "rosa" }, access,
      dependencies({ companyExists: async () => ok(false), findPrivateThemeForUpdate, savePrivateTheme }));
    expect(result).toMatchObject({ success: false, error: { code: "COMPANY_NOT_FOUND" } });
    expect(findPrivateThemeForUpdate).not.toHaveBeenCalled();
    expect(savePrivateTheme).not.toHaveBeenCalled();
  });

  test("returns PERSISTENCE_UNAVAILABLE when the row cannot be read", async () => {
    const failure: AssignPrivateStoreThemeError = { code: "PERSISTENCE_UNAVAILABLE", message: "down" };
    expect(await assignPrivateStoreTheme({ privateTheme: "rosa" }, access, dependencies({ findPrivateThemeForUpdate: async () => err(failure) }))).toEqual(err(failure));
  });
});
