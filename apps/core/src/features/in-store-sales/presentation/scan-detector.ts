/**
 * Tells a code reader from a person typing: a burst is 3 or more characters less than 50 ms apart, ended by Enter less than
 * 100 ms after the last one. Initial values, adjustable; no reader configuration.
 */
export const burstMinCharacters = 3;
export const burstMaxGapMs = 50;
export const burstEnterGapMs = 100;

export type ScanState = Readonly<{ text: string; time: number }>;
export type ScanKey = Readonly<{ key: string; time: number }>;
/** `start`: a burst may begin with this key, so what the focused field holds now is kept. */
export type ScanStep = Readonly<{ state: ScanState; event: "start" | "continue" | "none" }> | Readonly<{ state: ScanState; event: "scan"; code: string }>;

export const emptyScan: ScanState = { text: "", time: 0 };
const modifiers = new Set(["Shift", "CapsLock", "Alt", "AltGraph"]);

export function scanStep(state: ScanState, { key, time }: ScanKey): ScanStep {
  if (modifiers.has(key)) return { state, event: "none" };
  if (key === "Enter") {
    const scanned = state.text.length >= burstMinCharacters && time - state.time < burstEnterGapMs;
    return scanned ? { state: emptyScan, event: "scan", code: state.text } : { state: emptyScan, event: "none" };
  }
  if (key.length !== 1) return { state: emptyScan, event: "none" };
  const continues = state.text !== "" && time - state.time < burstMaxGapMs;
  return { state: { text: continues ? state.text + key : key, time }, event: continues ? "continue" : "start" };
}
