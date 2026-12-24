import { expect, test, vi } from "vitest";
import { RequestError } from "@core/app/lib/request";
import { issueVoucher } from "@core/src/features/in-store-sales/presentation/issue-voucher";

const lost = async (): Promise<never> => { throw new TypeError("Failed to fetch"); };
const preview = async () => ({ digest: "d" });

test("a lost answer of the voucher is repeated once with the same digest and ends issued or unknown", async () => {
  const issue = vi.fn().mockImplementationOnce(lost).mockResolvedValueOnce({});
  expect(await issueVoucher({ preview, issue })).toBe("issued");
  expect(issue.mock.calls).toEqual([["d"], ["d"]]);
  const silent = vi.fn(lost);
  expect(await issueVoucher({ preview, issue: silent })).toBe("unknown");
  expect(silent).toHaveBeenCalledTimes(2);
});

test("a refused voucher fails without a repeat, and a preview that never answers issues nothing", async () => {
  const issue = vi.fn(async (): Promise<never> => { throw new RequestError(409, { error: { code: "TOKEN_REFUSED" } }); });
  expect(await issueVoucher({ preview, issue })).toBe("failed");
  expect(issue).toHaveBeenCalledTimes(1);
  const unused = vi.fn();
  expect(await issueVoucher({ preview: lost, issue: unused })).toBe("failed");
  expect(unused).not.toHaveBeenCalled();
});
