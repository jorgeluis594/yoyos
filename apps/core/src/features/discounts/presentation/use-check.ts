import { useEffect, useRef, useState } from "react";
import { useFetcher } from "react-router";

export const checkRetryMs = 3000;

/** A loader's answer to a check, or that the check itself got no answer. */
export type CheckAnswer<T> = Readonly<{ check: T }> | Readonly<{ checkFailed: true }>;

/**
 * Asks core what it has after a lost answer, again every few seconds until it answers. `url` null asks nothing.
 * Saving stays blocked while a check is pending.
 */
export function useCheck<T>(url: string | null, onAnswer: (answer: T) => void): boolean {
  const fetcher = useFetcher<CheckAnswer<T>>();
  const [attempt, setAttempt] = useState(0);
  const asked = useRef<Readonly<{ url: string; data: unknown }> | null>(null);
  const { load, state, data } = fetcher;

  useEffect(() => {
    if (url === null) { asked.current = null; return; }
    asked.current = { url, data };
    void load(url);
    // `data` is only remembered to tell this request's answer from the previous one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, attempt, load]);

  useEffect(() => {
    if (url === null || state !== "idle" || !data || !asked.current || asked.current.data === data) return;
    if ("checkFailed" in data) {
      const timer = setTimeout(() => setAttempt((count) => count + 1), checkRetryMs);
      return () => clearTimeout(timer);
    }
    asked.current = null;
    onAnswer(data.check);
  }, [url, state, data, onAnswer]);

  return url !== null;
}
