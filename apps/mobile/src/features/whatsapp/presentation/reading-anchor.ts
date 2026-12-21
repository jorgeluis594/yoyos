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
  const topVisible = (): string | null => {
    const top = offset + viewport;
    for (const [id, cell] of cells) if (cell.y <= top && top < cell.y + cell.height) return id;
    return null;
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
    viewportLayout(height: number) { viewport = height; },
    scrolled(next: number) {
      offset = next;
      if (!settling) reanchor();
    },
    /** The seller touched the list: from here the top visible message is the anchor, and nothing is corrected under the finger. */
    dragStarted() { moving = true; pinned = null; settling = false; },
    scrollEnded() { moving = false; },
    /** The notice's message was just placed; it stays the anchor until the seller drags. */
    pin(id: string) { pinned = id; },
    contentChanged() { settling = true; },
    /** One frame after `contentChanged`: the offset that puts the anchor back where it was, or null when nothing has to move. */
    settle(): number | null {
      settling = false;
      if (moving || anchor === null) return null;
      const edge = edgeOf(anchor.id);
      if (edge === null) return null;
      const target = Math.max(0, edge - anchor.distance);
      return Math.abs(target - offset) < 1 ? null : target;
    },
  } as const;
}

export type ReadingAnchor = ReturnType<typeof createReadingAnchor>;
