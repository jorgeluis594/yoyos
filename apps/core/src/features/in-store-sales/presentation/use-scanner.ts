import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { emptyScan, scanStep } from "@core/src/features/in-store-sales/presentation/scan-detector";

type Field = HTMLInputElement | HTMLTextAreaElement;

/** What the focused field holds, and how to put it back. Setting it through the native setter makes React see the previous value. */
function keepField(): () => void {
  const element = document.activeElement;
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) return () => {};
  const { value, selectionStart, selectionEnd } = element;
  return () => restore(element, value, selectionStart, selectionEnd);
}

function restore(element: Field, value: string, start: number | null, end: number | null) {
  const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  if (start !== null) element.setSelectionRange(start, end);
}

/**
 * Listens on `document`, before any field, so a scan works wherever the focus is. At the first key of a burst `keep` answers how to
 * undo what the burst is about to type; once confirmed, its Enter is cancelled, the field is restored and the code is handed over.
 */
export function useScanner(onScan: (code: string) => void, keep: () => () => void = () => () => {}) {
  const handlers = useRef({ onScan, keep });
  useEffect(() => { handlers.current = { onScan, keep }; });
  useEffect(() => {
    let state = emptyScan;
    let undo: () => void = () => {};
    const listen = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey) { state = emptyScan; return; }
      const step = scanStep(state, { key: event.key, time: event.timeStamp });
      state = step.state;
      if (step.event === "start") {
        const field = keepField();
        const rest = handlers.current.keep();
        // The screen's state goes back first, so the field's text is restored over it: an empty one dispatches nothing.
        undo = () => { flushSync(rest); field(); };
      }
      // A space inside a code must not press the focused button.
      if (step.event === "continue" && event.key === " " && event.target instanceof HTMLButtonElement) event.preventDefault();
      if (step.event !== "scan") return;
      event.preventDefault();
      event.stopPropagation();
      undo();
      handlers.current.onScan(step.code);
    };
    document.addEventListener("keydown", listen, true);
    return () => document.removeEventListener("keydown", listen, true);
  }, []);
}

/** Confirmed codes are looked up one at a time, in the order they were scanned; `pending` hears how many are left. */
export function createScanQueue<T>(lookUp: (code: string) => Promise<T>, apply: (code: string, found: T) => void, pending: (count: number) => void) {
  let last: Promise<void> = Promise.resolve();
  let count = 0;
  return (code: string) => {
    pending(++count);
    last = last.then(async () => { apply(code, await lookUp(code)); }).catch(() => {}).finally(() => pending(--count));
  };
}
