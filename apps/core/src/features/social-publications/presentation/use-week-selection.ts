import { useCallback, useEffect, useState } from "react";

export type WeekSelection = Readonly<{ index: number; via: "pointer" | "keyboard" }> | null;

/** A touch that moves farther than this is a scroll, not a tap. */
const tapSlop = 10;
const selectable = '[data-slot="week-hit"], tr[data-week-index]';

/** One selected week shared by the chart and the table. A tap anywhere selects the week under it, or clears. */
export function useWeekSelection() {
  const [selection, setSelection] = useState<WeekSelection>(null);
  const select = useCallback((index: number, via: "pointer" | "keyboard" = "pointer") => setSelection({ index, via }), []);
  const clear = useCallback(() => setSelection(null), []);

  useEffect(() => {
    let start: { x: number; y: number } | null = null;
    const down = (event: PointerEvent) => { start = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null; };
    const up = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !start) return;
      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y) > tapSlop;
      start = null;
      if (moved) return;
      const week = event.target instanceof Element ? event.target.closest<HTMLElement>(selectable) : null;
      setSelection(week ? { index: Number(week.dataset.weekIndex), via: "pointer" } : null);
    };
    const cancel = () => { start = null; };
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
    };
  }, []);

  return { selection, select, clear };
}
