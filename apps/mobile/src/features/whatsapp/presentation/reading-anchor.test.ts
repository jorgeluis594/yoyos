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

  test("an expected mark gives the offset before the layout and settle then finds nothing left to correct", () => {
    const anchor = chat();
    anchor.scrolled(100);
    expect(anchor.expectGrowth(new Map([["m1", 48]]))).toBe(148);
    anchor.scrolled(148); // the scroll that follows must not renew the anchor from the old layout
    addMark(anchor, "m1", 48);
    expect(anchor.settle()).toBeNull();
  });

  test("an expected mark that turns out taller is corrected by the difference", () => {
    const anchor = chat();
    anchor.scrolled(100);
    expect(anchor.expectGrowth(new Map([["m1", 48]]))).toBe(148);
    anchor.scrolled(148);
    addMark(anchor, "m1", 60);
    expect(anchor.settle()).toBe(160);
  });

  test("expected growth above the anchor, at the bottom or while dragging gives no offset", () => {
    const anchor = chat();
    anchor.scrolled(100);
    expect(anchor.expectGrowth(new Map([["m5", 48]]))).toBeNull();
    anchor.dragStarted();
    expect(anchor.expectGrowth(new Map([["m1", 48]]))).toBeNull();
    const bottom = chat();
    bottom.scrolled(0);
    expect(bottom.expectGrowth(new Map([["m0", 48]]))).toBeNull();
  });

  // Offset 100: the viewport shows 100..350, so m0 (0..100) is entirely below the screen and m1 (100..200) is the lowest visible one.
  test("a mark entirely below the screen is left to the native prop", () => {
    const anchor = chat();
    anchor.scrolled(100);
    expect(anchor.expectGrowth(new Map([["m0", 48]]))).toBeNull();
    // Nothing was promised, so the anchor is still renewed by scrolling.
    anchor.scrolled(110);
    addMark(anchor, "m0", 48);
    expect(anchor.settle()).toBe(158);
  });

  test("one mark below the screen and one visible give only the visible one", () => {
    const anchor = chat();
    anchor.scrolled(100);
    expect(anchor.expectGrowth(new Map([["m0", 48], ["m2", 48]]))).toBe(148);
  });

  test("a mark on the partly visible lowest cell counts", () => {
    const anchor = chat();
    anchor.scrolled(150); // m1 (100..200) is cut by the lower edge
    expect(anchor.expectGrowth(new Map([["m1", 48]]))).toBe(198);
  });

  test("one mark added and one removed, both visible, give no offset", () => {
    const anchor = chat();
    anchor.scrolled(100);
    expect(anchor.expectGrowth(new Map([["m1", 48], ["m2", -48]]))).toBeNull();
    // Nothing was promised: a later change is still settled.
    addMark(anchor, "m2", 48);
    expect(anchor.settle()).toBe(148);
  });

  test("a mark removed alone gives minus its height", () => {
    const anchor = chat();
    anchor.scrolled(100);
    addMark(anchor, "m1", 48);
    anchor.settle();
    anchor.scrolled(148);
    expect(anchor.expectGrowth(new Map([["m1", -48]]))).toBe(100);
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

  describe("fully scrolled up", () => {
    /** Six cells of 100 dp after 12 dp of padding, in a viewport of 250 dp. */
    function padded(footer = 0) {
      const anchor = createReadingAnchor();
      anchor.viewportLayout(250);
      ids.forEach((id, index) => { anchor.cellLayout(id, 12 + index * 100, 100); anchor.underLayout(id, 0); });
      return { anchor, footer };
    }
    const markOnM4 = (anchor: ReturnType<typeof createReadingAnchor>) => {
      anchor.underLayout("m4", 48);
      anchor.cellLayout("m4", 412, 148);
      anchor.cellLayout("m5", 560, 100);
      anchor.contentChanged();
    };

    test("the padding above the oldest message anchors on it", () => {
      const { anchor } = padded();
      anchor.scrolled(374); // 12 + 600 + 12 = 624 is the top edge, past the oldest cell
      markOnM4(anchor);
      expect(anchor.settle()).toBe(422);
    });

    test("the footer above the oldest message anchors on it", () => {
      const { anchor } = padded();
      anchor.scrolled(422); // the viewport also shows a 48 dp footer
      markOnM4(anchor);
      expect(anchor.settle()).toBe(470);
    });

    test("a button partly visible above the oldest message anchors on it", () => {
      const { anchor } = padded();
      anchor.scrolled(392);
      markOnM4(anchor);
      expect(anchor.settle()).toBe(440);
    });

    test("messages that left the list are never the anchor", () => {
      const anchor = createReadingAnchor();
      anchor.viewportLayout(250);
      ids.forEach((id, index) => { anchor.cellLayout(id, index * 100, 100); anchor.underLayout(id, 0); });
      anchor.cellLayout("m6", 600, 100);
      anchor.cellLayout("m7", 700, 100);
      anchor.listed(new Set(ids));
      anchor.scrolled(374);
      anchor.underLayout("m4", 48);
      anchor.cellLayout("m4", 400, 148);
      anchor.cellLayout("m5", 548, 100);
      anchor.contentChanged();
      expect(anchor.settle()).toBe(422);
    });
  });

  describe("a scroll that arrives while settling", () => {
    test("the notice's placement gets its anchor from the scroll that arrived before the correction", () => {
      const anchor = chat();
      anchor.pin("m1");
      anchor.contentChanged();
      anchor.scrolled(120);
      expect(anchor.settle()).toBeNull();
      addMark(anchor, "m0", 48);
      expect(anchor.settle()).toBe(168);
    });

    test("the same after an older anchor", () => {
      const anchor = chat();
      anchor.scrolled(300);
      anchor.pin("m1");
      anchor.contentChanged();
      anchor.scrolled(120);
      expect(anchor.settle()).toBeNull();
      addMark(anchor, "m0", 48);
      expect(anchor.settle()).toBe(168);
    });
  });
});
