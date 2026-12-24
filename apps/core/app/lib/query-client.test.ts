import { MutationObserver, onlineManager, QueryObserver } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { createQueryClient } from "./query-client";
import { RequestError } from "./request";

const open = () => {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { href: "http://localhost/es-PE/orders/7?tab=1", pathname: "/es-PE/orders/7", assign } });
  return assign;
};
const refused = (status: number, code: string) => () => Promise.reject(new RequestError(status, { code, error: code }));
const read = (queryFn: () => Promise<unknown>) => createQueryClient().fetchQuery({ queryKey: ["x"], queryFn }).catch(() => undefined);
const save = (mutationFn: () => Promise<unknown>) => new MutationObserver(createQueryClient(), { mutationFn }).mutate().catch(() => undefined);
afterEach(() => { vi.unstubAllGlobals(); onlineManager.setOnline(true); });

test("a deactivated person leaves for their screen from a query and from a mutation", async () => {
  const assign = open();
  await read(refused(403, "ACCESS_DEACTIVATED"));
  await save(refused(403, "ACCESS_DEACTIVATED"));
  expect(assign.mock.calls).toEqual([["/es-PE/access-deactivated"], ["/es-PE/access-deactivated"]]);
});

test("a refused role loads the page again with its notice", async () => {
  const assign = open();
  await save(refused(403, "PERMISSION_DENIED"));
  expect(assign).toHaveBeenCalledExactlyOnceWith("http://localhost/es-PE/orders/7?tab=1&denied=role");
});

test("an expired session and a feature that is off stay on the screen", async () => {
  const assign = open();
  await read(refused(401, "UNAUTHENTICATED"));
  await save(refused(403, "FEATURE_OFF"));
  await save(refused(403, "COMPANY_REQUIRED"));
  expect(assign).not.toHaveBeenCalled();
});

test("a failed save is not sent again, by itself or on reconnecting", async () => {
  onlineManager.setOnline(false);
  const send = vi.fn(() => Promise.reject(new TypeError("network")));
  await save(send);
  onlineManager.setOnline(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(send).toHaveBeenCalledTimes(1);
});

test("a failed read is not repeated by itself", async () => {
  const load = vi.fn(() => Promise.reject(new TypeError("network")));
  const unsubscribe = new QueryObserver(createQueryClient(), { queryKey: ["x"], queryFn: load }).subscribe(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 10));
  unsubscribe();
  expect(load).toHaveBeenCalledTimes(1);
});
