/** At this offset or less the chat is at the bottom: there is nothing to hold and the newest message stays visible. */
const bottomThreshold = 10;

/**
 * Keeps the message being read in place when marks, question boxes or the strip add height. The native
 * `maintainVisibleContentPosition` handles new messages but anchors on the lowest visible cell, so a mark that grows a cell above
 * it moves the bubbles above the mark. This holds the distance between the anchor bubble's bottom edge and the viewport bottom
 * and says by how much to scroll to restore it.
 *
 * Positions are in content coordinates of the inverted list (0 is the newest end). The edge of a message is the bottom of its
 * bubble: the cell's `y` plus the height of what goes under the bubble (mark and question boxes).
 */
export function createReadingAnchor() {
  const cells = new Map<string, Readonly<{ y: number; height: number }>>();
  const under = new Map<string, number>();
  let viewport = 0;
  let offset = 0;
  let anchor: Readonly<{ id: string; distance: number }> | null = null;
  // The notice's message is the anchor from its placement until the seller first drags.
  let pinned: string | null = null;
  let moving = false;
  // From a content size change until the correction one frame later: the layout is still catching up with the content.
  let settling = false;

  const edgeOf = (id: string): number | null => {
    const cell = cells.get(id);
    return cell === undefined ? null : cell.y + (under.get(id) ?? 0);
  };
  // The cell the top edge of the viewport falls in. Past the oldest cell (the list's padding or its footer, when scrolled fully up)
  // it is the oldest loaded message: the greatest `y` at or before the top edge.
  const topVisible = (): string | null => {
    const top = offset + viewport;
    let found: string | null = null;
    let foundY = -Infinity;
    for (const [id, cell] of cells) if (cell.y <= top && cell.y > foundY) { found = id; foundY = cell.y; }
    return found;
  };
  const reanchor = () => {
    if (offset <= bottomThreshold) { anchor = null; return; }
    const id = pinned ?? topVisible();
    const edge = id === null ? null : edgeOf(id);
    anchor = id === null || edge === null ? null : { id, distance: edge - offset };
  };

  return {
    cellLayout(id: string, y: number, height: number) { cells.set(id, { y, height }); },
    underLayout(id: string, height: number) { under.set(id, height); },
    /** The messages now in the list: the positions of the ones that left it must not be picked as the anchor. */
    listed(ids: ReadonlySet<string>) {
      for (const id of [...cells.keys()]) if (!ids.has(id)) cells.delete(id);
      for (const id of [...under.keys()]) if (!ids.has(id)) under.delete(id);
    },
    viewportLayout(height: number) { viewport = height; },
    scrolled(next: number) {
      offset = next;
      if (!settling) reanchor();
    },
    /** The seller touched the list: from here the top visible message is the anchor, and nothing is corrected under the finger. */
    dragStarted() { moving = true; pinned = null; settling = false; },
    scrollEnded() { moving = false; },
    /** The list is being taken to its newest end (a send or a retry): there is nothing left to hold. */
    toBottom() { offset = 0; anchor = null; pinned = null; settling = false; },
    /** The notice's message was just placed; it stays the anchor until the seller drags. */
    pin(id: string) { pinned = id; anchor = null; },
    contentChanged() { settling = true; },
    /**
     * Marks about to appear (+height) or disappear (-height) under their message, known before the layout reports them: the offset that
     * holds the anchor in the same frame as the new content, or null. Only cells that reach into the viewport (or lie above its lower
     * edge) up to the anchor count: `maintainVisibleContentPosition` already compensates the ones entirely below the screen, so each
     * change is corrected by exactly one of the two. `settle` still corrects whatever the estimate missed. When the net change is zero
     * the content size does not change, so nothing is sent and `settling` stays false.
     */
    expectGrowth(changes: ReadonlyMap<string, number>): number | null {
      const at = anchor === null ? undefined : cells.get(anchor.id);
      if (moving || at === undefined) return null;
      let growth = 0;
      for (const [id, height] of changes) {
        const cell = cells.get(id);
        if (cell !== undefined && cell.y + cell.height > offset && cell.y <= at.y) growth += height;
      }
      if (growth === 0) return null;
      settling = true;
      return offset + growth;
    },
    /** One frame after `contentChanged`: the offset that puts the anchor back where it was, or null when nothing has to move. */
    settle(): number | null {
      settling = false;
      // A scroll that arrived while settling (the notice's placement) only moved the offset: renew the anchor from it.
      const held = anchor;
      if (moving || held === null) { if (!moving) reanchor(); return null; }
      const edge = edgeOf(held.id);
      if (edge === null) { reanchor(); return null; }
      const target = Math.max(0, edge - held.distance);
      return Math.abs(target - offset) < 1 ? null : target;
    },
  } as const;
}

export type ReadingAnchor = ReturnType<typeof createReadingAnchor>;
