import assert from "node:assert/strict";
import { test } from "node:test";
import { instantToWallTime, parseWallTime, wallTimeToInstant } from "./store-time.ts";

const instant = (day, time, zone) => wallTimeToInstant({ day, time }, zone).toISOString();

test("turns 2026-11-30 20:00 in America/Lima into 2026-12-01T01:00:00Z", () => {
  assert.equal(instant("2026-11-30", "20:00", "America/Lima"), "2026-12-01T01:00:00.000Z");
});

test("turns an instant back into the same Lima day and minute", () => {
  assert.deepEqual(instantToWallTime(new Date("2026-12-01T01:00:00.000Z"), "America/Lima"), { day: "2026-11-30", time: "20:00" });
  const wall = { day: "2026-11-30", time: "23:59" };
  assert.deepEqual(instantToWallTime(wallTimeToInstant(wall, "America/Lima"), "America/Lima"), wall);
});

test("rejects 2026-02-30 and 24:00", () => {
  assert.equal(parseWallTime("2026-02-30", "10:00").error.code, "INVALID_DATE");
  assert.equal(parseWallTime("2026-13-01", "10:00").error.code, "INVALID_DATE");
  assert.equal(parseWallTime("hoy", "10:00").error.code, "INVALID_DATE");
  assert.equal(parseWallTime("2026-02-28", "24:00").error.code, "INVALID_TIME");
  assert.equal(parseWallTime("2026-02-28", "10:60").error.code, "INVALID_TIME");
  assert.deepEqual(parseWallTime("2024-02-29", "23:59"), { success: true, data: { day: "2024-02-29", time: "23:59" } });
});

test("uses the offset of the resulting instant on a daylight saving day: 2026-03-08 20:00 in America/New_York is 2026-03-09T00:00:00Z", () => {
  assert.equal(instant("2026-03-08", "20:00", "America/New_York"), "2026-03-09T00:00:00.000Z");
});

test("resolves 02:30 inside the America/New_York spring gap of 2026-03-08 to 03:30 local time, 2026-03-08T07:30:00Z", () => {
  const result = wallTimeToInstant({ day: "2026-03-08", time: "02:30" }, "America/New_York");
  assert.equal(result.toISOString(), "2026-03-08T07:30:00.000Z");
  assert.deepEqual(instantToWallTime(result, "America/New_York"), { day: "2026-03-08", time: "03:30" });
});

test("resolves 02:30 inside the Europe/Berlin spring gap of 2026-03-29 to 03:30 local time, 2026-03-29T01:30:00Z", () => {
  const result = wallTimeToInstant({ day: "2026-03-29", time: "02:30" }, "Europe/Berlin");
  assert.equal(result.toISOString(), "2026-03-29T01:30:00.000Z");
  assert.deepEqual(instantToWallTime(result, "Europe/Berlin"), { day: "2026-03-29", time: "03:30" });
});

test("resolves the repeated 02:30 of 2026-10-25 in Europe/Berlin to its earlier instant, 2026-10-25T00:30:00Z", () => {
  assert.equal(instant("2026-10-25", "02:30", "Europe/Berlin"), "2026-10-25T00:30:00.000Z");
});

test("resolves the repeated 01:30 of 2026-11-01 in America/New_York to its earlier instant, 2026-11-01T05:30:00Z", () => {
  assert.equal(instant("2026-11-01", "01:30", "America/New_York"), "2026-11-01T05:30:00.000Z");
});

test("resolves a zone east of UTC without daylight saving: Asia/Tokyo 2026-12-01 08:00 is 2026-11-30T23:00:00Z", () => {
  assert.equal(instant("2026-12-01", "08:00", "Asia/Tokyo"), "2026-11-30T23:00:00.000Z");
});

test("round-trips a wall time whose zone offset has seconds: 1900-01-01 20:00 in America/Lima", () => {
  const wall = { day: "1900-01-01", time: "20:00" };
  assert.deepEqual(instantToWallTime(wallTimeToInstant(wall, "America/Lima"), "America/Lima"), wall);
});
