import { afterEach, expect, test, vi } from "vitest";
import { configuredSender } from "@core/src/shared/emails/infrastructure/configured-sender";

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

test("without email variables the sender is an error value, and the web process still refuses to start", async () => {
  expect(configuredSender({ NODE_ENV: "production" })).toMatchObject({ success: false, error: { code: "EMAIL_MISCONFIGURED" } });
  vi.stubEnv("NODE_ENV", "production");
  for (const name of ["EMAIL_TRANSPORT", "EMAIL_FROM", "RESEND_API_KEY"]) vi.stubEnv(name, undefined);
  vi.resetModules();
  const emails = await import("@core/src/shared/emails/composition");
  expect(await emails.sendEmail({ to: "a@example.test", subject: "s", html: "h", text: "t", idempotencyKey: "k" })).toMatchObject({ success: false, error: { code: "EMAIL_SEND_FAILED" } });
  expect(() => emails.requireEmailConfiguration()).toThrow("EMAIL_FROM must be a valid sender name and address");
});

test("each transport needs its own variables", () => {
  expect(configuredSender({ EMAIL_TRANSPORT: "resend", EMAIL_FROM: "Yoyos <cuentas@yoyos.test>" })).toMatchObject({ success: false, error: { message: "RESEND_API_KEY is required when EMAIL_TRANSPORT=resend" } });
  expect(configuredSender({ EMAIL_TRANSPORT: "resend", EMAIL_FROM: "Yoyos <cuentas@yoyos.test>", RESEND_API_KEY: "re_test" })).toMatchObject({ success: true });
  expect(configuredSender({ EMAIL_TRANSPORT: "carrier", EMAIL_FROM: "Yoyos <cuentas@yoyos.test>" })).toMatchObject({ success: false });
});
