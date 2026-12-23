import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { issueVoucher } from "@core/src/features/in-store-sales/presentation/issue-voucher";

const lost = () => err({ code: "no_answer", message: "No answer" });
const preview = async () => ok({ digest: "d" });

test("a lost answer of the voucher is repeated once with the same digest and ends issued or unknown", async () => {
  const issue = vi.fn().mockResolvedValueOnce(lost()).mockResolvedValueOnce(ok({}));
  expect(await issueVoucher({ preview, issue })).toBe("issued");
  expect(issue.mock.calls).toEqual([["d"], ["d"]]);
  const silent = vi.fn(async () => lost());
  expect(await issueVoucher({ preview, issue: silent })).toBe("unknown");
  expect(silent).toHaveBeenCalledTimes(2);
});

test("a refused voucher fails without a repeat, and a preview that never answers issues nothing", async () => {
  const issue = vi.fn(async () => err({ code: "TOKEN_REFUSED", message: "" }));
  expect(await issueVoucher({ preview, issue })).toBe("failed");
  expect(issue).toHaveBeenCalledTimes(1);
  const unused = vi.fn();
  expect(await issueVoucher({ preview: async () => lost(), issue: unused })).toBe("failed");
  expect(unused).not.toHaveBeenCalled();
});
