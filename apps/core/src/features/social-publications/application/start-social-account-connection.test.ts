import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { startSocialAccountConnection, type StartSocialAccountConnectionDependencies } from "./start-social-account-connection";

const access = { companyId: "11111111-1111-4111-8111-111111111111" as CompanyId, userId: "user-1" };
const now = new Date("2026-12-04T15:00:00.000Z");

function dependencies(overrides: Partial<StartSocialAccountConnectionDependencies> = {}): StartSocialAccountConnectionDependencies {
  return {
    newState: () => "state-1",
    clock: () => now,
    requestSeconds: 600,
    isLocale: (value) => value === "es-PE" || value === "pt-BR",
    sealRequest: (request) => ok(`sealed:${JSON.stringify(request)}`),
    authorizationUrl: (state) => ok(new URL(`https://tiktok.test/authorize?client_key=key&scope=user.info.basic,video.list&response_type=code&state=${state}`)),
    ...overrides,
  };
}

test("starting a connection seals a request bound to the company, the user and the locale and redirects to the authorize URL with state and both scopes", async () => {
  const sealRequest = vi.fn((request: unknown) => ok(`sealed:${JSON.stringify(request)}`));
  const result = startSocialAccountConnection({ channel: "tiktok", locale: "pt-BR" }, access, dependencies({ sealRequest }));
  expect(result.success && result.data.redirectTo.searchParams.get("state")).toBe("state-1");
  expect(result.success && result.data.redirectTo.searchParams.get("scope")).toBe("user.info.basic,video.list");
  expect(sealRequest).toHaveBeenCalledWith({ state: "state-1", companyId: access.companyId, userId: "user-1", locale: "pt-BR", expiresAt: new Date("2026-12-04T15:10:00.000Z") });
  expect(result.success && result.data.requestCookie).toContain("sealed:");
});

test("starting a connection without client key answers unconfigured and stores nothing", () => {
  const unconfigured = { code: "SOCIAL_NETWORK_UNCONFIGURED", message: "not configured" } as const;
  const result = startSocialAccountConnection({ channel: "tiktok", locale: "es-PE" }, access, dependencies({ authorizationUrl: () => err(unconfigured) }));
  expect(result).toEqual(err(unconfigured));
});

test("starting a connection answers token seal unavailable when the key cannot seal", () => {
  const unavailable = { code: "TOKEN_SEAL_UNAVAILABLE", message: "no key" } as const;
  expect(startSocialAccountConnection({ channel: "tiktok", locale: "es-PE" }, access, dependencies({ sealRequest: () => err(unavailable) }))).toEqual(err(unavailable));
});

test("starting a connection for a channel other than TikTok or with an unknown locale is refused", () => {
  expect(startSocialAccountConnection({ channel: "instagram", locale: "es-PE" }, access, dependencies())).toMatchObject({ success: false, error: { code: "CHANNEL_NOT_SUPPORTED" } });
  expect(startSocialAccountConnection({ channel: "tiktok", locale: "en-US" }, access, dependencies())).toMatchObject({ success: false, error: { code: "INVALID_LOCALE" } });
});
