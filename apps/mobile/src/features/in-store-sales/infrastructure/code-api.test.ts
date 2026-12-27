import { err, ok } from "@shared/functional";
import { bag } from "../testing/sale-fixtures";
import { createCodeApi } from "./code-api";

test("a code is looked up in the branch of the sale", async () => {
  const request = jest.fn(async () => ok({ match: { status: "sellable", variant: bag } }));
  const result = await createCodeApi(request).find("ABC 10/1", "branch");
  expect(result).toEqual(ok({ status: "sellable", variant: bag }));
  expect(request).toHaveBeenCalledWith("/api/in-store-sales/codes?code=ABC+10%2F1&branchId=branch", expect.anything());
});

test("a refused or invalid answer is a failed lookup, never an unknown code", async () => {
  const refused = jest.fn(async () => err({ code: "API_ERROR" as const, message: "No", http: { status: 403, body: { code: "BRANCH_NOT_ALLOWED" } } }));
  expect(await createCodeApi(refused).find("a", null)).toMatchObject({ success: false, error: { code: "BRANCH_NOT_ALLOWED" } });
  const invalid = jest.fn(async () => ok({}));
  expect(await createCodeApi(invalid).find("a", null)).toMatchObject({ success: false, error: { code: "UNAVAILABLE" } });
});
