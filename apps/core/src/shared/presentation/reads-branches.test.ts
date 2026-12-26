import { expect, test } from "vitest";
import { readsBranches } from "@core/src/shared/presentation/reads-branches";

const request = (value?: string) => ({ header: (name: string) => name === "x-branches" ? value : undefined });

test("only a request with x-branches: 1 is of a client that knows branches", () => {
  expect(readsBranches(request("1"))).toBe(true);
  expect(readsBranches(request("0"))).toBe(false);
  expect(readsBranches(request())).toBe(false);
});
