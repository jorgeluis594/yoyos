import { err, ok } from "@shared/functional";
import { lookUpScannedCode, type FindCode } from "./look-up-scanned-code";

const match = { status: "deactivated" as const, name: "Polo" };
const found = (known: string) => jest.fn<ReturnType<FindCode>, Parameters<FindCode>>(async (code) => ok(code === known ? match : null));

test("a UPC is asked with its leading zero only when it is unknown", async () => {
  const exact = found("012345678905");
  expect(await lookUpScannedCode(exact)({ code: "012345678905", type: "upc_a" }, "branch")).toEqual(ok(match));
  expect(exact.mock.calls).toEqual([["012345678905", "branch"]]);

  const longer = found("0012345678905");
  expect(await lookUpScannedCode(longer)({ code: "012345678905", type: "upc_a" }, null)).toEqual(ok(match));
  expect(longer.mock.calls.map(([code]) => code)).toEqual(["012345678905", "0012345678905"]);

  const shorter = found("750123456789");
  expect(await lookUpScannedCode(shorter)({ code: "0750123456789", type: "ean13" }, null)).toEqual(ok(match));
  expect(shorter.mock.calls.map(([code]) => code)).toEqual(["0750123456789", "750123456789"]);
});

test("another kind of code, a failed lookup and a too long code are not asked twice", async () => {
  const other = found("0012345678905");
  expect(await lookUpScannedCode(other)({ code: "012345678905", type: "code128" }, null)).toEqual(ok(null));
  expect(other).toHaveBeenCalledTimes(1);

  const failure = err({ code: "UNAVAILABLE" as const, message: "offline" });
  const offline = jest.fn(async () => failure);
  expect(await lookUpScannedCode(offline)({ code: "012345678905", type: "upc_a" }, null)).toEqual(failure);
  expect(offline).toHaveBeenCalledTimes(1);

  const never = found("x");
  expect(await lookUpScannedCode(never)({ code: "x".repeat(101), type: "qr" }, null)).toEqual(ok(null));
  expect(never).not.toHaveBeenCalled();
});
