import { useCallback, useRef } from "react";

/**
 * Focus for a destination that may mount later or replace the element that held it (a disconnect removes the block, or swaps it for the empty state's button).
 * `destination` goes on whichever element receives focus; `arm` asks for focus on the next destination to mount; `focusNow` focuses the one mounted.
 */
export function useFocusDestination() {
  const target = useRef<HTMLElement | null>(null);
  const pending = useRef(false);
  const destination = useCallback((node: HTMLElement | null) => {
    target.current = node;
    if (node !== null && pending.current) { pending.current = false; node.focus(); }
  }, []);
  const arm = useCallback(() => { pending.current = true; }, []);
  const disarm = useCallback(() => { pending.current = false; }, []);
  /** Focuses the mounted destination and disarms; keeps the request armed when none is mounted yet. */
  const settle = useCallback(() => {
    if (!pending.current || target.current === null) return;
    pending.current = false;
    target.current.focus();
  }, []);
  const focusNow = useCallback(() => { target.current?.focus(); }, []);
  return { destination, arm, disarm, settle, focusNow };
}
