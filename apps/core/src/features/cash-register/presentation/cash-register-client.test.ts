// @vitest-environment jsdom
import { expect, test, vi } from "vitest";
import { privateFetch } from "@core/app/lib/private-fetch";
import { cashRegisterClient, openRegisterRequest } from "@core/src/features/cash-register/presentation/cash-register-client";

vi.mock("@core/app/lib/private-fetch", async (original) => {
  const actual = await original<typeof import("@core/app/lib/private-fetch")>();
  return { ...actual, privateFetch: vi.fn(actual.privateFetch) };
});

const recording = () => vi.fn<typeof fetch>(async () => Response.json({}, { status: 500 }));
const visit = (path: string) => window.history.pushState({}, "", path);
const id = "00000000-0000-4000-8000-000000000001";

// A path without the prefix is redirected to the company's one, and the browser repeats a redirected POST as a GET: nothing is saved.
test("every write and read of the register keeps the page's locale prefix", async () => {
  visit("/es-PE/cash-register");
  const fetcher = recording();
  const client = cashRegisterClient(fetcher);
  await client.open({ shiftId: id, openingAmount: 1 });
  await client.recordExpense({ expenseId: id, shiftId: id, amount: 1, motive: "Taxi" });
  await client.voidExpense(id);
  await client.close({ shiftId: id, countedAmount: 1, expectedCash: 1 });
  await client.read();
  await client.readShift(id);
  expect(fetcher.mock.calls.map(([path, init]) => [init?.method ?? "GET", path])).toEqual([
    ["POST", "/es-PE/cash-register/data"], ["POST", "/es-PE/cash-register/data"], ["POST", "/es-PE/cash-register/data"], ["POST", "/es-PE/cash-register/data"],
    ["GET", "/es-PE/cash-register/data"], ["GET", `/es-PE/cash-register/data?shiftId=${id}`],
  ]);
});

test("opening from another page keeps its locale prefix", async () => {
  visit("/pt-BR/in-store-sale");
  const fetcher = recording();
  await openRegisterRequest({ shiftId: id, openingAmount: 1 }, fetcher);
  expect(fetcher.mock.calls[0]![0]).toBe("/pt-BR/cash-register/data");
});

// `privateFetch` is what leaves the page when the person's access changed under an open screen.
test("the register's own requests go through privateFetch", async () => {
  visit("/es-PE/cash-register");
  vi.stubGlobal("fetch", recording());
  vi.mocked(privateFetch).mockClear();
  await cashRegisterClient().read();
  await openRegisterRequest({ shiftId: id, openingAmount: 1 });
  expect(privateFetch).toHaveBeenCalledTimes(2);
  vi.unstubAllGlobals();
});

test("an expired session or a refusal is not left in doubt", async () => {
  visit("/es-PE/cash-register");
  const signedOut = Object.defineProperties(new Response("<html>"), { redirected: { value: true }, url: { value: "http://localhost/es-PE/login" } });
  const expense = { expenseId: id, shiftId: id, amount: 1, motive: "Taxi" };
  expect(await cashRegisterClient(async () => signedOut).recordExpense(expense)).toEqual({ kind: "refused_access", reason: "signed_out" });
  const off = async () => Response.json({ code: "FEATURE_OFF", error: "Feature is off" }, { status: 403 });
  expect(await cashRegisterClient(off).recordExpense(expense)).toEqual({ kind: "refused_access", reason: "feature_off" });
});
