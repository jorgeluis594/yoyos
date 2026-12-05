import { expect, test } from "vitest";
import { connectionState, type SocialAccountConnectionId, type SocialAccountConnectionView } from "@core/src/features/social-publications/domain/social-account-connection";

const day = (text: string) => new Date(`2026-12-${text}T12:00:00Z`);
const view = (changes: Partial<SocialAccountConnectionView> = {}): SocialAccountConnectionView => ({
  id: "33333333-3333-4333-8333-333333333333" as SocialAccountConnectionId, channel: "tiktok", displayName: "Kira Store", status: "connected",
  firstImportCompletedAt: null, lastImportSucceededAt: null, lastImportFailedAt: null, ...changes,
});

test("a connection without a row is not connected", () => {
  expect(connectionState(null)).toEqual({ kind: "not_connected" });
});

test("a connection whose first import has not finished and has not failed shows the first import running", () => {
  expect(connectionState(view())).toEqual({ kind: "connected", displayName: "Kira Store", import: { kind: "first_running" } });
});

test("a connection whose first import failed after its retries shows the first import failed", () => {
  expect(connectionState(view({ lastImportFailedAt: day("04") }))).toEqual({ kind: "connected", displayName: "Kira Store", import: { kind: "first_failed" } });
});

test("a connection whose last failure is newer than its last success shows it could not update, with the last success", () => {
  const state = connectionState(view({ firstImportCompletedAt: day("01"), lastImportSucceededAt: day("02"), lastImportFailedAt: day("03") }));
  expect(state).toEqual({ kind: "connected", displayName: "Kira Store", import: { kind: "update_failed", lastSucceededAt: day("02") } });
});

test("a successful import after a failure shows the connection updated", () => {
  const state = connectionState(view({ firstImportCompletedAt: day("01"), lastImportSucceededAt: day("04"), lastImportFailedAt: null }));
  expect(state).toEqual({ kind: "connected", displayName: "Kira Store", import: { kind: "updated", at: day("04") } });
  expect(connectionState(view({ firstImportCompletedAt: day("01"), lastImportSucceededAt: day("04"), lastImportFailedAt: day("03") })))
    .toMatchObject({ import: { kind: "updated", at: day("04") } });
});

test("a reconnect connection shows reconnect with its display name", () => {
  expect(connectionState(view({ status: "reconnect", firstImportCompletedAt: day("01"), lastImportSucceededAt: day("02") }))).toEqual({ kind: "reconnect", displayName: "Kira Store" });
});
