import { expect, test } from "vitest";
import type { SocialConnectionState } from "@core/src/features/social-publications/domain/social-account-connection";
import { parseConnectResult, socialConnectionJsonSchema, toSocialConnectionJson } from "./social-connection-json";

const at = new Date("2026-12-04T11:10:00.000Z");
const states: SocialConnectionState[] = [
  { kind: "not_connected" },
  { kind: "reconnect", displayName: "Kira Store" },
  { kind: "connected", displayName: "Kira Store", import: { kind: "first_running" } },
  { kind: "connected", displayName: "Kira Store", import: { kind: "first_failed" } },
  { kind: "connected", displayName: "Kira Store", import: { kind: "updated", at } },
  { kind: "connected", displayName: "Kira Store", import: { kind: "update_failed", lastSucceededAt: at } },
];

test.each(states)("the loader JSON of %o matches its schema", (state) => {
  const json = toSocialConnectionJson(state);
  expect(socialConnectionJsonSchema.parse(json)).toEqual(json);
});

test("instants travel as ISO text", () => {
  expect(toSocialConnectionJson(states[4])).toEqual({ state: "connected", displayName: "Kira Store", import: { kind: "updated", at: "2026-12-04T11:10:00.000Z" } });
});

test("a return result is one of the five known values, anything else shows nothing", () => {
  for (const known of ["connected", "cancelled", "permission_missing", "expired", "failed"]) expect(parseConnectResult(known)).toBe(known);
  expect(parseConnectResult("start_failed")).toBeNull();
  expect(parseConnectResult("<script>")).toBeNull();
  expect(parseConnectResult(null)).toBeNull();
});
