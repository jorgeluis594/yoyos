import { describe, expect, test } from "vitest";
import { parseAssignArguments } from "./assign-store-design";

const company = "6f1c5a7e-3b2d-4e8a-9c10-1a2b3c4d5e6f";

describe("parseAssignArguments", () => {
  test("reads the company and a registered private theme", () => {
    expect(parseAssignArguments(["--company", company, "--theme", "rosa"])).toEqual({ success: true, data: { companyId: company, privateTheme: "rosa" } });
  });

  test("reads an empty theme as removing the private theme", () => {
    expect(parseAssignArguments(["--company", company, "--theme", ""])).toEqual({ success: true, data: { companyId: company, privateTheme: null } });
  });

  test("stops on an unknown or public theme id", () => {
    for (const theme of ["gone", "boutique"]) expect(parseAssignArguments(["--company", company, "--theme", theme])).toMatchObject({ success: false, error: { code: "UNKNOWN_PRIVATE_THEME" } });
  });

  test("stops on a missing or malformed company, a missing theme or an unknown option", () => {
    expect(parseAssignArguments(["--theme", "rosa"])).toMatchObject({ success: false, error: { code: "INVALID_ARGUMENTS" } });
    expect(parseAssignArguments(["--company", "not-a-uuid", "--theme", "rosa"])).toMatchObject({ success: false, error: { code: "INVALID_ARGUMENTS" } });
    expect(parseAssignArguments(["--company", company])).toMatchObject({ success: false, error: { code: "INVALID_ARGUMENTS" } });
    expect(parseAssignArguments(["--company", company, "--theme", "rosa", "--force"])).toMatchObject({ success: false, error: { code: "INVALID_ARGUMENTS" } });
  });
});
