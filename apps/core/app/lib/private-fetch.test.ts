import { afterEach, expect, test, vi } from "vitest";
import { privateFetch } from "./private-fetch";

afterEach(() => vi.unstubAllGlobals());

const open = () => {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { href: "http://localhost/es-PE/orders/7?tab=1", pathname: "/es-PE/orders/7", assign } });
  return assign;
};
const answer = (response: Response) => vi.stubGlobal("fetch", vi.fn(async () => response));

test("a refused action shows the role notice and reloads the page", async () => {
  const assign = open();
  answer(Response.json({ code: "PERMISSION_DENIED", error: "Forbidden" }, { status: 403 }));
  const response = await privateFetch("/api/orders/7/cancel", { method: "POST" });
  expect(assign).toHaveBeenCalledExactlyOnceWith("http://localhost/es-PE/orders/7?tab=1&denied=role");
  // The client still reads the answer.
  expect(await response.json()).toMatchObject({ code: "PERMISSION_DENIED" });
});

test("a deactivated person leaves for their screen, by the code or by the redirect", async () => {
  const assign = open();
  answer(Response.json({ code: "ACCESS_DEACTIVATED", error: "Access deactivated" }, { status: 403 }));
  await privateFetch("/api/orders");
  answer(Object.defineProperties(new Response("<html>"), { redirected: { value: true }, url: { value: "http://localhost/es-PE/access-deactivated" } }));
  await privateFetch("/es-PE/settings/store-appearance/catalog-cards");
  expect(assign.mock.calls).toEqual([["/es-PE/access-deactivated"], ["/es-PE/access-deactivated"]]);
});

test("any other answer stays on the page", async () => {
  const assign = open();
  for (const response of [Response.json({ ok: true }), Response.json({ code: "COMPANY_REQUIRED", error: "x" }, { status: 403 }), new Response("no", { status: 403 })]) {
    answer(response);
    expect(await privateFetch("/api/x")).toBe(response);
  }
  expect(assign).not.toHaveBeenCalled();
});
