import { beforeEach, expect, test, vi } from "vitest";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const { resolveCurrentAccess, requireCompany, bindCompanyToRequest, complete } = vi.hoisted(() => ({ resolveCurrentAccess: vi.fn(), requireCompany: vi.fn(), bindCompanyToRequest: vi.fn(), complete: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/current-user", () => ({ resolveCurrentAccess }));
vi.mock("@core/src/shared/infrastructure/logger", () => ({ bindCompanyToRequest, log: { error: vi.fn() } }));
vi.mock("@core/src/features/users", () => ({ requireCompany }));
vi.mock("@core/src/features/social-publications/composition", () => ({ socialAccounts: { complete } }));
const { loader } = await import("./social-account-callback");

const company = { id: "11111111-1111-4111-8111-111111111111", country: "PE" };
const signedIn = () => { resolveCurrentAccess.mockResolvedValue({ success: true, data: {} }); requireCompany.mockReturnValue({ success: true, data: { company, user: { id: "user-1" }, permissions: permissionsOf("admin") } }); };
const call = (url: string, headers: Record<string, string> = {}) => loader({ request: new Request(`https://app.yoyos.lat${url}`, { headers }), params: {}, context: {} } as never);
const redirected = async (promise: Promise<unknown>) => { const outcome = await promise.then((value) => value, (thrown) => thrown) as Response; return { status: outcome.status, location: outcome.headers.get("location"), cookie: outcome.headers.get("set-cookie") }; };
beforeEach(() => { vi.clearAllMocks(); });

test("the callback redirects to the starting locale with the result and clears the request cookie with Path=/", async () => {
  signedIn();
  complete.mockResolvedValue({ outcome: { success: true, data: { connectionId: "c", displayName: "Kira Store" } }, locale: "pt-BR" });
  const answer = await redirected(call("/tiktok/callback?state=s&code=c&scopes=user.info.basic", { cookie: "a=1; social_connect_request=sealed" }));
  expect(answer).toEqual({ status: 302, location: "/pt-BR/social-publications?connection=connected", cookie: expect.stringContaining("social_connect_request=; Path=/; Max-Age=0") });
  expect(complete).toHaveBeenCalledWith({ requestCookie: "sealed", state: "s", code: "c", error: null }, { companyId: company.id, userId: "user-1" });
  expect(bindCompanyToRequest).toHaveBeenCalledWith(company.id);
});

test.each([
  ["CONNECT_REQUEST_EXPIRED", "expired"], ["CONNECTION_CANCELLED", "cancelled"], ["VIDEOS_PERMISSION_MISSING", "permission_missing"],
  ["SOCIAL_NETWORK_UNCONFIGURED", "failed"], ["SOCIAL_NETWORK_UNAVAILABLE", "failed"], ["TOKEN_SEAL_UNAVAILABLE", "failed"], ["PERSISTENCE_UNAVAILABLE", "failed"],
])("the callback redirects a %s outcome to the %s result", async (code, result) => {
  signedIn();
  complete.mockResolvedValue({ outcome: { success: false, error: { code, message: "x" } }, locale: "es-PE" });
  const answer = await redirected(call("/tiktok/callback?error=access_denied&error_description=no"));
  expect(answer.location).toBe(`/es-PE/social-publications?connection=${result}`);
  expect(answer.cookie).toContain("Path=/");
});

test("the callback falls back to the company's country when the request could not be opened", async () => {
  signedIn();
  complete.mockResolvedValue({ outcome: { success: false, error: { code: "CONNECT_REQUEST_EXPIRED", message: "x" } }, locale: null });
  expect((await redirected(call("/tiktok/callback?state=s&code=c"))).location).toBe("/es-PE/social-publications?connection=expired");
});

test("the callback without a session redirects to login, without a verified company to check-email or register, and on an auth outage answers 503, storing nothing", async () => {
  resolveCurrentAccess.mockResolvedValue({ success: false, error: { code: "UNAUTHENTICATED" } });
  expect((await redirected(call("/tiktok/callback?state=s&code=c"))).location).toBe("/login");
  resolveCurrentAccess.mockResolvedValue({ success: true, data: {} });
  requireCompany.mockReturnValue({ success: false, error: { code: "EMAIL_VERIFICATION_REQUIRED" } });
  expect((await redirected(call("/tiktok/callback"))).location).toBe("/check-email");
  requireCompany.mockReturnValue({ success: false, error: { code: "COMPANY_REQUIRED" } });
  expect((await redirected(call("/tiktok/callback"))).location).toBe("/register");
  resolveCurrentAccess.mockResolvedValue({ success: false, error: { code: "AUTH_SERVICE_UNAVAILABLE" } });
  expect((await redirected(call("/tiktok/callback"))).status).toBe(503);
  resolveCurrentAccess.mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect((await redirected(call("/tiktok/callback"))).status).toBe(503);
  resolveCurrentAccess.mockResolvedValue({ success: false, error: { code: "SOMETHING_ELSE" } });
  expect((await redirected(call("/tiktok/callback"))).status).toBe(500);
  expect(complete).not.toHaveBeenCalled();
});

test("the callback still clears the cookie and redirects to the failed result when completing throws", async () => {
  signedIn();
  complete.mockRejectedValue(new Error("check violation"));
  const answer = await redirected(call("/tiktok/callback?state=s&code=c"));
  expect(answer).toEqual({ status: 302, location: "/es-PE/social-publications?connection=failed", cookie: expect.stringContaining("social_connect_request=; Path=/; Max-Age=0") });
});
