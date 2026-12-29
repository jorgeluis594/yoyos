import { expect, test } from "vitest";
import { afterSignIn, keepingOrigin, originOf } from "./auth-origin";

test("the origin of a sign-in is a known flag and never an address", () => {
  expect(afterSignIn("?from=account-deletion")).toBe("/delete-account");
  expect(afterSignIn("?from=invitation")).toBe("/invitations");
  for (const search of ["?from=https://evil.example", "?from=//evil.example", "?from=/team", "?from=toString", "?from=__proto__", "?from=app", ""]) {
    expect(originOf(search)).toBeNull();
    expect(afterSignIn(search)).toBe("/dashboard");
    expect(keepingOrigin("/login", search)).toBe("/login");
  }
  // Only the flag travels, not the rest of the address.
  expect(keepingOrigin("/login", "?token=abc&from=account-deletion&next=//evil.example")).toBe("/login?from=account-deletion");
});
