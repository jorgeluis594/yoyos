import { expect, test } from "vitest";
import routes from "./routes";

type Entry = { path?: string; file: string; id?: string; children?: Entry[] };
const entries = routes as unknown as Entry[];

test("GET /tiktok/callback is a top-level route outside both private layouts and outside :locale, so no middleware redirects it to a localized copy", () => {
  const callback = entries.find((entry) => entry.path === "tiktok/callback");
  expect(callback).toMatchObject({ file: "routes/social-account-callback.ts", id: "social-account-callback" });
  const nested = (list: Entry[]): Entry[] => list.flatMap((entry) => entry.children ? [...entry.children, ...nested(entry.children)] : []);
  expect(nested(entries).filter((entry) => entry.path === "tiktok/callback")).toEqual([]);
  expect(entries.some((entry) => entry.file === "routes/private-layout.tsx" && entry.children?.some((child) => child.file.includes("social-account-callback")))).toBe(false);
});
