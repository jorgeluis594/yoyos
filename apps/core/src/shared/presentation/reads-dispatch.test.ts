import { expect, test } from "vitest";
import { readsDispatch } from "@core/src/shared/presentation/reads-dispatch";

const request = (headers: Record<string, string>) => ({ header: (name: string) => headers[name] });

test("only a client that sends the header with 1 reads dispatch days", () => {
  expect(readsDispatch(request({ "x-delivery-dispatch": "1" }))).toBe(true);
  expect(readsDispatch(request({ "x-delivery-dispatch": "true" }))).toBe(false);
  expect(readsDispatch(request({}))).toBe(false);
});
