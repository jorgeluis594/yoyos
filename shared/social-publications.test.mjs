import assert from "node:assert/strict";
import { test } from "node:test";
import { offeredMetrics, offersContentType, parseTypedCount, parseTypedDuration, socialChannels, splitDuration } from "./social-publications.ts";

const count = (text) => parseTypedCount(text);
const duration = (hours, minutes) => parseTypedDuration(hours, minutes);

test("whatsapp offers only story and tiktok offers no story", () => {
  assert.deepEqual(["live", "video", "photo", "story"].filter((type) => offersContentType("whatsapp", type)), ["story"]);
  assert.equal(offersContentType("tiktok", "story"), false);
  assert.deepEqual(socialChannels.filter((channel) => offersContentType(channel, "story")), ["instagram", "whatsapp", "facebook"]);
});

test("a live and a story offer views only", () => {
  for (const channel of socialChannels) {
    if (offersContentType(channel, "live")) assert.deepEqual(offeredMetrics(channel, "live"), ["viewCount"]);
    if (offersContentType(channel, "story")) assert.deepEqual(offeredMetrics(channel, "story"), ["viewCount"]);
  }
});

test("a facebook video offers views and shares but not saves", () => {
  assert.deepEqual(offeredMetrics("facebook", "video"), ["viewCount", "shareCount"]);
  assert.deepEqual(offeredMetrics("facebook", "photo"), ["viewCount", "shareCount"]);
});

test("a tiktok or instagram photo offers views, saves and shares", () => {
  assert.deepEqual(offeredMetrics("tiktok", "photo"), ["viewCount", "saveCount", "shareCount"]);
  assert.deepEqual(offeredMetrics("instagram", "photo"), ["viewCount", "saveCount", "shareCount"]);
  assert.deepEqual(offeredMetrics("instagram", "video"), ["viewCount", "saveCount", "shareCount"]);
});

test("reads 1200, 1 200, 1.200 and 1,200 as the same count", () => {
  for (const text of ["1200", "1 200", "1.200", "1,200", " 1200 "]) assert.deepEqual(count(text), { success: true, data: 1200 });
  assert.deepEqual(count("1 200 000"), { success: true, data: 1_200_000 });
});

test("rejects 1,5 and 1.2 as not whole", () => {
  for (const text of ["1,5", "1.2", "1.20", "12.3456"]) assert.equal(count(text).error.code, "NOT_WHOLE");
});

test("rejects 1.2k, 1k, mil and a sign as not digits", () => {
  for (const text of ["1.2k", "1k", "mil", "-5", "+5", "12a"]) assert.equal(count(text).error.code, "NOT_DIGITS", text);
});

test("rejects a count above 999 999 999", () => {
  assert.deepEqual(count("999 999 999"), { success: true, data: 999_999_999 });
  assert.equal(count("1 000 000 000").error.code, "TOO_LARGE");
  assert.equal(count("99999999999999999999").error.code, "TOO_LARGE");
});

test("reads an empty count as not entered and 0 as zero", () => {
  assert.deepEqual(count(""), { success: true, data: null });
  assert.deepEqual(count("   "), { success: true, data: null });
  assert.deepEqual(count("0"), { success: true, data: 0 });
});

test("carries 90 minutes into 1 h 30 min and 2 h 90 min into 3 h 30 min", () => {
  assert.deepEqual(duration("", "90"), { success: true, data: 90 });
  assert.deepEqual(splitDuration(90), { hours: 1, minutes: 30 });
  assert.deepEqual(duration("2", "90"), { success: true, data: 210 });
  assert.deepEqual(splitDuration(210), { hours: 3, minutes: 30 });
});

test("counts an empty hours or minutes field as zero when the other is filled", () => {
  assert.deepEqual(duration("2", ""), { success: true, data: 120 });
  assert.deepEqual(duration("", "45"), { success: true, data: 45 });
});

test("rejects a duration of zero and one above 24 hours, also after carrying", () => {
  for (const [hours, minutes] of [["0", "0"], ["0", ""], ["", "0"], ["25", ""], ["24", "90"], ["", "1441"]]) {
    assert.equal(duration(hours, minutes).error.code, "OUT_OF_RANGE", `${hours}/${minutes}`);
  }
  assert.deepEqual(duration("24", "0"), { success: true, data: 1440 });
  assert.equal(duration("1,5", "").error.code, "NOT_WHOLE");
  assert.equal(duration("", "2.5").error.code, "NOT_WHOLE");
});

test("reads both duration fields empty as no duration", () => {
  assert.deepEqual(duration("", ""), { success: true, data: null });
  assert.deepEqual(duration(" ", " "), { success: true, data: null });
});

test("rejects a leading zero group and mixed separators instead of reading them as a count", () => {
  assert.equal(count("0.500").error.code, "NOT_WHOLE");
  assert.equal(count("1.200,000").error.code, "NOT_DIGITS");
  assert.equal(count("1,200.5").error.code, "NOT_WHOLE");
  assert.equal(count("1.200 000").error.code, "NOT_DIGITS");
  assert.deepEqual(count("12.345.678"), { success: true, data: 12_345_678 });
});
