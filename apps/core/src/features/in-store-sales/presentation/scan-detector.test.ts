// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createElement, useState } from "react";
import { expect, test, vi } from "vitest";
import { emptyScan, scanStep, type ScanKey } from "@core/src/features/in-store-sales/presentation/scan-detector";
import { useScanner } from "@core/src/features/in-store-sales/presentation/use-scanner";
import { createScanQueue } from "@shared/scan-queue";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function scans(keys: readonly ScanKey[]) {
  let state = emptyScan;
  return keys.flatMap((key) => {
    const step = scanStep(state, key);
    state = step.state;
    return step.event === "scan" ? [step.code] : [];
  });
}
const typed = (text: string, gap: number, enterGap = gap): ScanKey[] =>
  [...[...text].map((key, index) => ({ key, time: index * gap })), { key: "Enter", time: (text.length - 1) * gap + enterGap }];

test("a burst ended by Enter is a scan", () => {
  expect(scans(typed("POLO-M", 10))).toEqual(["POLO-M"]);
  expect(scans([{ key: "Shift", time: 0 }, ...typed("ABC", 40, 90)])).toEqual(["ABC"]);
});

test("typing by hand is not a scan", () => {
  expect(scans(typed("POLO-M", 120))).toEqual([]);
  expect(scans(typed("AB", 10))).toEqual([]);
  expect(scans(typed("ABC", 10, 150))).toEqual([]);
});

test("a scan restores the field it was typed into", () => {
  const onScan = vi.fn();
  function Field() {
    const [value, setValue] = useState("3");
    useScanner(onScan);
    return createElement("div", null, createElement("input", { value, onChange: (event: { target: HTMLInputElement }) => setValue(event.target.value) }),
      createElement("output", null, value));
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  act(() => root.render(createElement(Field)));
  const input = container.querySelector("input")!;
  input.focus();
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  let prevented = false;
  act(() => {
    for (const key of "GORRA") {
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      set.call(input, input.value + key);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    prevented = enter.defaultPrevented;
  });
  expect(onScan).toHaveBeenCalledWith("GORRA");
  expect([input.value, container.querySelector("output")!.textContent, prevented]).toEqual(["3", "3", true]);
  act(() => root.unmount());
  container.remove();
});

test("scans are resolved in order", async () => {
  const applied: string[] = [];
  const pending: number[] = [];
  const release = new Map<string, () => void>();
  const enqueue = createScanQueue((code) => new Promise<string>((resolve) => release.set(code, () => resolve(code))),
    (code) => applied.push(code), (count) => pending.push(count));
  for (const code of ["a", "b", "c"]) enqueue(code);
  for (const code of ["a", "b", "c"]) {
    await vi.waitFor(() => expect(release.has(code)).toBe(true));
    // The next lookup does not start before this one answers.
    expect(release.size).toBe(["a", "b", "c"].indexOf(code) + 1);
    release.get(code)!();
  }
  await vi.waitFor(() => expect(applied).toEqual(["a", "b", "c"]));
  await vi.waitFor(() => expect(pending).toEqual([1, 2, 3, 2, 1, 0]));
});
