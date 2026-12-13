import { afterEach, expect, test, vi } from "vitest";
import { clearedConnectRequestCookie, connectRequestCookie, readConnectRequestCookie } from "./social-connect-cookie";

afterEach(() => vi.unstubAllEnvs());

test("the request cookie is set with Path=/, HttpOnly and SameSite=Lax, and Secure outside development", () => {
  vi.stubEnv("NODE_ENV", "production");
  expect(connectRequestCookie("sealed", 600)).toBe("social_connect_request=sealed; Path=/; Max-Age=600; HttpOnly; SameSite=Lax; Secure");
  vi.stubEnv("NODE_ENV", "development");
  expect(connectRequestCookie("sealed", 600)).not.toContain("Secure");
});

test("the cleared cookie uses the same Path=/ so the browser drops the one that was set", () => {
  vi.stubEnv("NODE_ENV", "production");
  expect(clearedConnectRequestCookie()).toBe("social_connect_request=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure");
});

test("the request cookie is read among the others, and its absence is null", () => {
  expect(readConnectRequestCookie("a=1; social_connect_request=abc_-; b=2")).toBe("abc_-");
  expect(readConnectRequestCookie("a=1")).toBeNull();
  expect(readConnectRequestCookie(null)).toBeNull();
  expect(readConnectRequestCookie("social_connect_request=")).toBeNull();
});
