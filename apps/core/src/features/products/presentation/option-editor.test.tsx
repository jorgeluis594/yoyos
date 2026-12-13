// @vitest-environment jsdom
import { afterEach, expect, test } from "vitest";
import { blusa, click, find, mountForm, unmount, type Mounted } from "@core/src/features/products/presentation/variant-photos-test-kit";

let mounted: Mounted | null = null;
afterEach(() => { if (mounted) unmount(mounted); mounted = null; });

test("no option value shows a photo button", () => {
  mounted = mountForm({}, blusa(5));
  click(find("Editar Color"));
  const editor = mounted.container.querySelector("fieldset") ?? mounted.container;
  expect(editor.querySelectorAll("input").length).toBeGreaterThan(0);
  const named = [...editor.querySelectorAll("button, label, [aria-label]")].filter((node) => /foto/i.test(`${node.textContent} ${node.getAttribute("aria-label") ?? ""}`));
  expect(named).toHaveLength(0);
});
