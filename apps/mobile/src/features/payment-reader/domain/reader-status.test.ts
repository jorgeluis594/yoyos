import { deriveReaderStatus, type ReaderStatusInput } from "./reader-status";

const now = new Date("2026-12-07T10:00:00Z");
const minutesAgo = (minutes: number) => now.getTime() - minutes * 60_000;
const base: ReaderStatusInput = {
  checking: false,
  intent: "on",
  activationFailed: false,
  accessGranted: true,
  entries: [],
  lastReceived: null,
  online: true,
  batteryRestricted: false,
  now,
};
const derive = (changes: Partial<ReaderStatusInput>) => deriveReaderStatus({ ...base, ...changes });
const entry = (status: "pending" | "failed_retryable" | "refused", postedAt = minutesAgo(5)) => ({ status, postedAt });

test("is not active after a deliberate turn-off even with access granted", () => {
  expect(derive({ intent: "turned_off", accessGranted: true })).toEqual({ kind: "not_active", reason: "turned_off" });
});

test("is not active the first time and when the activation failed", () => {
  expect(derive({ intent: "never", accessGranted: false })).toEqual({ kind: "not_active", reason: "never" });
  expect(derive({ intent: "never", accessGranted: false, activationFailed: true })).toEqual({ kind: "not_active", reason: "activation_failed" });
});

test("is checking while the access is being checked", () => {
  expect(derive({ checking: true, accessGranted: false })).toEqual({ kind: "checking" });
});

test("is stopped when the reader is on and access was revoked", () => {
  expect(derive({ accessGranted: false })).toEqual({ kind: "stopped" });
});

test("shows unsent payments with the refusal cause when refusal and offline both apply", () => {
  const status = derive({ online: false, entries: [entry("pending"), entry("refused")] });
  expect(status).toMatchObject({ kind: "active", unsent: { count: 2, cause: "refused" } });
});

test("shows the failure text, not the no-connection text, when core answered 503 while the phone is online", () => {
  const status = derive({ online: true, entries: [entry("failed_retryable")] });
  expect(status).toMatchObject({ kind: "active", unsent: { count: 1, cause: "refused" } });
});

test("shows the no-connection text only when the phone has no connection", () => {
  expect(derive({ online: false, entries: [entry("pending"), entry("failed_retryable")] })).toMatchObject({ unsent: { count: 2, cause: "offline" } });
  expect(derive({ online: true, entries: [entry("pending")] })).toMatchObject({ unsent: null });
});

test("shows no notice for pending payments while online", () => {
  expect(derive({ online: true, entries: [entry("pending"), entry("pending")] })).toMatchObject({ kind: "active", unsent: null });
});

test("does not count payments read more than one hour ago as unsent", () => {
  const status = derive({ online: false, entries: [entry("pending", minutesAgo(61)), entry("refused", minutesAgo(90))] });
  expect(status).toMatchObject({ kind: "active", unsent: null });
});

test("shows no last payment until core acknowledged one", () => {
  expect(derive({})).toMatchObject({ lastReceived: null });
  const lastReceived = { at: new Date("2026-12-07T09:58:00Z"), provider: "yape" as const };
  expect(derive({ lastReceived })).toMatchObject({ lastReceived });
});

test("carries the battery restriction", () => {
  expect(derive({ batteryRestricted: true })).toMatchObject({ kind: "active", batteryRestricted: true });
});
