// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { RequestError } from "@core/app/lib/request";
import { closedShiftQuery, openRegisterMutation, registerQuery, registerRefusal } from "@core/src/features/cash-register/presentation/register-query";

afterEach(() => vi.unstubAllGlobals());
const id = "00000000-0000-4000-8000-000000000001";

// A path without the prefix is redirected to the company's one, and the browser repeats a redirected POST as a GET: nothing is saved.
test("every write and read of the register keeps the page's locale prefix", async () => {
  const fetchStub = vi.fn<typeof fetch>(async () => Response.json({}, { status: 500 }));
  vi.stubGlobal("fetch", fetchStub);
  window.history.replaceState(null, "", "/pt-BR/in-store-sale");
  const signal = new AbortController().signal;
  await openRegisterMutation.mutationFn({ intent: "open", shiftId: id, openingAmount: 1 }).catch(() => {});
  await registerQuery(null).queryFn({ signal }).catch(() => {});
  await closedShiftQuery(id).queryFn({ signal }).catch(() => {});
  expect(fetchStub.mock.calls.map(([path]) => path)).toEqual(["/pt-BR/cash-register/data", "/pt-BR/cash-register/data", `/pt-BR/cash-register/data?shiftId=${id}`]);
});

test("only a save that core cannot have made is said as not sent", () => {
  const typed = (status: number, code: string) => new RequestError(status, { error: { code } });
  expect(registerRefusal(new RequestError(0, null))).toEqual({ kind: "not_sent" });
  expect(registerRefusal(typed(503, "PERSISTENCE_UNAVAILABLE"))).toEqual({ kind: "not_sent" });
  expect(registerRefusal(typed(409, "SHIFT_CLOSED"))).toEqual({ kind: "refused", error: { code: "SHIFT_CLOSED" } });
  expect(registerRefusal(new RequestError(403, { code: "FEATURE_OFF", error: "off" }))).toEqual({ kind: "refused_access", reason: "feature_off" });
  for (const error of [new TypeError("Failed to fetch"), new RequestError(500, null), new RequestError(409, "<html>")]) expect(registerRefusal(error)).toEqual({ kind: "in_doubt" });
});
