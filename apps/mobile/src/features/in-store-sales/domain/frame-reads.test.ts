import { codeOf, emptyFrame, frameStep, insideFrame, type FrameEvent, type FrameState } from "./frame-reads";

/** The camera reporting these codes, and the clock ticking every 100 ms while there are codes in view. */
function camera() {
  let state: FrameState = emptyFrame;
  let now = 0;
  const reads: string[] = [];
  const step = (event: FrameEvent) => {
    const next = frameStep(state, event);
    state = next.state;
    if (next.read !== null) reads.push(next.read);
  };
  const run = (ms: number, ...codes: string[]) => {
    for (const end = now + ms; now < end;) {
      now += 100;
      for (const code of codes) step({ type: "seen", code, at: now });
      step({ type: "tick", at: now });
    }
  };
  return { run, reads, several: () => state.several };
}

test("a code in view for ten seconds counts once", () => {
  const { run, reads } = camera();
  run(200, "A");
  expect(reads).toEqual([]);
  run(9_800, "A");
  expect(reads).toEqual(["A"]);
});

test("a code held still, reported only every half second, counts once", () => {
  let state = emptyFrame;
  const reads: string[] = [];
  for (let at = 0; at <= 5_000; at += 100) {
    const next = frameStep(state, at % 500 === 0 ? { type: "seen", code: "A", at } : { type: "tick", at });
    state = next.state;
    if (next.read) reads.push(next.read);
  }
  expect(reads).toEqual(["A"]);
});

// Gaps between the reports of a label that never moved, measured on an Android emulator: the detector skips it.
test("the gaps measured on a motionless label do not count it again", () => {
  const { run, reads } = camera();
  run(500, "A");
  for (const gap of [2_098, 1_750, 1_638, 1_602, 1_433]) {
    run(Math.ceil(gap / 100) * 100 - 100);
    run(200, "A");
  }
  expect(reads).toEqual(["A"]);
});

test("a code out of view for more than 2.5 seconds counts again", () => {
  const { run, reads } = camera();
  run(500, "A");
  run(2_400);
  run(500, "A");
  expect(reads).toEqual(["A"]);
  run(2_600);
  run(500, "A");
  expect(reads).toEqual(["A", "A"]);
});

test("two codes read at the same moment count none until only one is read", () => {
  const { run, reads, several } = camera();
  run(1_000, "A", "B");
  expect(reads).toEqual([]);
  expect(several()).toBe(true);
  run(200, "B");
  expect(several()).toBe(true);
  expect(reads).toEqual([]);
  run(500, "B");
  expect(several()).toBe(false);
  expect(reads).toEqual(["B"]);
});

test("two codes that leave the frame together count none", () => {
  const { run, reads, several } = camera();
  run(300, "A", "B");
  run(3_000);
  expect(reads).toEqual([]);
  expect(several()).toBe(false);
});

test("a second code beside a counted one is not added while both are read", () => {
  const { run, reads } = camera();
  run(500, "A");
  run(1_000, "A", "B");
  expect(reads).toEqual(["A"]);
});

test("a raw value of null falls back to the data", () => {
  expect(codeOf({ data: "750 1234", raw: "7501234" })).toBe("7501234");
  expect(codeOf({ data: "7501234", raw: "null" })).toBe("7501234");
  expect(codeOf({ data: "7501234" })).toBe("7501234");
});

test("a code counts inside the frame only when its center is in it", () => {
  const frame = { origin: { x: 100, y: 100 }, size: { width: 200, height: 100 } };
  const code = (x: number, y: number) => ({ origin: { x, y }, size: { width: 40, height: 20 } });
  expect(insideFrame(code(90, 100), frame)).toBe(true);
  expect(insideFrame(code(70, 100), frame)).toBe(false);
  expect(insideFrame(code(150, 200), frame)).toBe(false);
});
