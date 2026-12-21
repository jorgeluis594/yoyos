import { createReadingAnchor } from "@mobile/features/whatsapp/presentation/reading-anchor";

const count = 6;
const ids = Array.from({ length: count }, (_, index) => `m${index}`);

/** Six messages of 100 dp each, newest (m0) first, in a viewport of 250 dp. */
function chat() {
  const anchor = createReadingAnchor();
  anchor.viewportLayout(250);
  ids.forEach((id, index) => { anchor.cellLayout(id, index * 100, 100); anchor.underLayout(id, 0); });
  return anchor;
}

/** A mark of `height` is under message `id`: its cell grows and every older cell shifts. */
function addMark(anchor: ReturnType<typeof chat>, id: string, height: number) {
  const index = Number(id.slice(1));
  anchor.underLayout(id, height);
  anchor.cellLayout(id, index * 100, 100 + height);
  for (let older = index + 1; older < count; older += 1) anchor.cellLayout(`m${older}`, older * 100 + height, 100);
  anchor.contentChanged();
}

describe("reading anchor", () => {
  // At offset 100 the viewport shows 100..350: m3 is the top visible message and its bubble bottom edge is 200 from the viewport bottom.
  test("a mark under the top visible message scrolls by exactly its height", () => {
    const anchor = chat();
    anchor.scrolled(100);
    addMark(anchor, "m3", 48);
    expect(anchor.settle()).toBe(148);
  });

  test("a mark under a message between the bottom and the top scrolls by its height", () => {
    const anchor = chat();
    anchor.scrolled(100);
    addMark(anchor, "m1", 48);
    expect(anchor.settle()).toBe(148);
  });

  test("growth above the anchor sends no scroll", () => {
    const anchor = chat();
    anchor.scrolled(100);
    addMark(anchor, "m5", 48);
    expect(anchor.settle()).toBeNull();
  });

  test("at the bottom nothing is held and no scroll is sent", () => {
    const anchor = chat();
    anchor.scrolled(0);
    addMark(anchor, "m0", 48);
    expect(anchor.settle()).toBeNull();
  });

  test("the notice's message stays the anchor until the first drag", () => {
    const anchor = chat();
    anchor.pin("m1");
    anchor.scrolled(120); // m3 is on top, but the notice's message m1 is the anchor
    addMark(anchor, "m0", 48);
    expect(anchor.settle()).toBe(168);
    // A mark under m3 does not move the notice's message, so nothing is sent.
    anchor.scrolled(168);
    addMark(anchor, "m3", 20);
    expect(anchor.settle()).toBeNull();
    anchor.dragStarted();
    anchor.scrollEnded();
    anchor.scrolled(168); // now the top visible message anchors
    addMark(anchor, "m1", 40);
    expect(anchor.settle()).toBe(208);
  });

  test("new messages get no second correction after the native adjustment", () => {
    const anchor = chat();
    anchor.scrolled(100);
    // A 60 dp message arrives at the bottom: every cell shifts and the native code moves the offset by the same amount.
    ids.forEach((id, index) => anchor.cellLayout(id, 60 + index * 100, 100));
    anchor.contentChanged();
    anchor.scrolled(160);
    expect(anchor.settle()).toBeNull();
  });

  test("loading older messages sends no scroll", () => {
    const anchor = chat();
    anchor.scrolled(100);
    anchor.cellLayout("m6", 600, 100);
    anchor.cellLayout("m7", 700, 100);
    anchor.contentChanged();
    expect(anchor.settle()).toBeNull();
  });

  test("nothing is sent while the seller drags", () => {
    const anchor = chat();
    anchor.scrolled(100);
    addMark(anchor, "m3", 48);
    anchor.dragStarted();
    expect(anchor.settle()).toBeNull();
  });

  test("the scroll the correction itself causes keeps the anchor distance", () => {
    const anchor = chat();
    anchor.scrolled(100);
    addMark(anchor, "m3", 48);
    expect(anchor.settle()).toBe(148);
    anchor.scrolled(148);
    addMark(anchor, "m3", 78);
    expect(anchor.settle()).toBe(178);
  });
});
