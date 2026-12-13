import { useCallback, useEffect, useRef, useState } from "react";

export type WeekSelection = Readonly<{ index: number; via: "pointer" | "keyboard" }> | null;

/** A touch that moves farther than this is a scroll, not a tap. */
const tapSlop = 10;
const selectable = '[data-slot="week-hit"], tr[data-week-index]';

/** One selected week shared by the chart and the table. A tap anywhere selects the week under it, or clears. */
export function useWeekSelection() {
  const [selection, setSelection] = useState<WeekSelection>(null);
  const select = useCallback((index: number, via: "pointer" | "keyboard" = "pointer") => setSelection({ index, via }), []);
  const clear = useCallback(() => setSelection(null), []);
  // Focus is keyboard input only when no pointer press caused it; programmatic and screen-reader focus count as keyboard.
  const lastInput = useRef<"pointer" | "keyboard">("keyboard");
  /** The chart took focus: with the keyboard, select the newest week even over a pointer selection. */
  const enter = useCallback((newest: number) => { if (lastInput.current === "keyboard") setSelection({ index: newest, via: "keyboard" }); }, []);
  /** The chart lost focus: only a keyboard selection ends with it, so a tap that selected a row keeps it. */
  const leave = useCallback(() => setSelection((current) => current?.via === "keyboard" ? null : current), []);

  useEffect(() => {
    let start: { x: number; y: number } | null = null;
    const down = (event: PointerEvent) => {
      lastInput.current = "pointer";
      start = event.pointerType === "touch" ? { x: event.clientX, y: event.clientY } : null;
      // A click lands on its week before any hover state has rendered.
      if (event.pointerType === "touch") return;
      const week = event.target instanceof Element ? event.target.closest<HTMLElement>(selectable) : null;
      if (week) setSelection({ index: Number(week.dataset.weekIndex), via: "pointer" });
    };
    const keyboard = () => { lastInput.current = "keyboard"; };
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
    document.addEventListener("keydown", keyboard);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", cancel);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", keyboard);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", cancel);
    };
  }, []);

  return { selection, select, clear, enter, leave };
}
