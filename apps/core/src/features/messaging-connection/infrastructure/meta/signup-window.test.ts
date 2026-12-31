// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { createSignupWindow, type SignupOutcome } from "./signup-window";

const config = { appId: "100", configurationId: "200", apiVersion: "v27.0" };
type Callback = (response: unknown) => void;
type Target = Window & { FB?: unknown; fbAsyncInit?: () => void };
const target = window as Target;

let callback: Callback | null;
const init = vi.fn();
const login = vi.fn((done: Callback) => { callback = done; window.open("https://www.facebook.com/dialog"); });
const sdk = { init, login };
const popup = () => ({}) as Window;

beforeEach(() => {
  vi.useFakeTimers();
  callback = null;
  window.open = vi.fn(popup);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  delete target.FB;
  delete target.fbAsyncInit;
  document.head.innerHTML = "";
});

const scripts = () => [...document.querySelectorAll("script")];
const say = (data: unknown, origin = "https://www.facebook.com") => window.dispatchEvent(new MessageEvent("message", { origin, data: typeof data === "string" ? data : JSON.stringify(data) }));
const finished = (data: unknown = { messaging_account_ids: ["900"], phone_number_id: "700" }, event = "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING") => ({ type: "WA_EMBEDDED_SIGNUP", event, data });
const withCode = () => callback!({ authResponse: { code: "signup-code" }, status: "connected" });
const withoutCode = () => callback!({ authResponse: null, status: "unknown" });

/** Opens the window with the script already there, so `FB.login` runs inside the call. */
function open(): Promise<SignupOutcome> {
  target.FB = sdk;
  const signup = createSignupWindow(config);
  signup.prepare();
  return signup.open();
}

test("finishes with the code and the message in either order", async () => {
  const expected = { kind: "finished", code: "signup-code", externalAccountId: "900", externalNumberId: "700" };
  const messageFirst = open();
  expect(login).toHaveBeenCalledWith(expect.any(Function), { config_id: "200", response_type: "code", override_default_response_type: true, extras: { version: "v5" } });
  expect(init).toHaveBeenCalledWith({ appId: "100", version: "v27.0", autoLogAppEvents: false, xfbml: false });
  say(finished());
  withCode();
  await expect(messageFirst).resolves.toEqual(expected);

  const codeFirst = open();
  withCode();
  await vi.advanceTimersByTimeAsync(2_999);
  say(finished(undefined, "FINISH"));
  await expect(codeFirst).resolves.toEqual(expected);
});

test("takes the account and the number from the message of the current version and treats several accounts or no number as incomplete", async () => {
  for (const data of [
    { messaging_account_ids: ["900", "901"], phone_number_id: "700" }, { messaging_account_ids: [], phone_number_id: "700" },
    { messaging_account_ids: ["900"] }, { waba_id: "900", phone_number_id: "700" },
  ]) {
    const outcome = open();
    say(finished(data));
    withCode();
    await expect(outcome).resolves.toEqual({ kind: "incomplete" });
  }
  const silent = open();
  withCode();
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(silent).resolves.toEqual({ kind: "incomplete" });
});

test("closing the window is a cancellation and finishing without a code is incomplete", async () => {
  const closed = open();
  withoutCode();
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(closed).resolves.toEqual({ kind: "cancelled" });

  const explained = open();
  say({ type: "WA_EMBEDDED_SIGNUP", event: "CANCEL", data: { error_message: "Not eligible" } });
  withoutCode();
  await expect(explained).resolves.toEqual({ kind: "cancelled" });

  const uncoded = open();
  say(finished());
  withoutCode();
  await expect(uncoded).resolves.toEqual({ kind: "incomplete" });
});

test("ignores a signup message from an origin that only ends like Meta's", async () => {
  const outcome = open();
  for (const origin of ["https://evilfacebook.com", "http://www.facebook.com", "https://facebook.com.evil.test", "null"]) say(finished(), origin);
  say("not json", "https://facebook.com");
  withCode();
  await vi.advanceTimersByTimeAsync(3_000);
  await expect(outcome).resolves.toEqual({ kind: "incomplete" });

  const bare = open();
  say(finished(), "https://facebook.com");
  withCode();
  await expect(bare).resolves.toMatchObject({ kind: "finished" });
});

test("says the window did not open when the script fails or the browser blocks it, and loads it again on the next press", async () => {
  await expect(createSignupWindow(null).open()).resolves.toEqual({ kind: "not_opened" });

  const signup = createSignupWindow(config);
  signup.prepare();
  expect(scripts().map((script) => script.src)).toEqual(["https://connect.facebook.net/en_US/sdk.js"]);
  const failing = signup.open();
  scripts()[0]!.onerror!(new Event("error"));
  await expect(failing).resolves.toEqual({ kind: "not_opened" });
  expect(scripts()).toHaveLength(0);

  const slow = signup.open();
  expect(scripts()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(slow).resolves.toEqual({ kind: "not_opened" });

  const loaded = signup.open();
  target.FB = sdk;
  window.open = vi.fn(() => null);
  const blocked = window.open;
  target.fbAsyncInit!();
  await expect(loaded).resolves.toEqual({ kind: "not_opened" });
  expect(window.open).toBe(blocked);

  window.open = vi.fn(popup);
  const again = signup.open();
  say(finished());
  withCode();
  await expect(again).resolves.toMatchObject({ kind: "finished" });
});
