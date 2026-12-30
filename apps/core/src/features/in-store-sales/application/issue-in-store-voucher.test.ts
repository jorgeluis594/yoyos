import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { issueInStoreVoucher, type IssueInStoreVoucherDependencies, type IssueInStoreVoucherInput, type VoucherAccess, type VoucherIssueError } from "@core/src/features/in-store-sales/application/issue-in-store-voucher";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";

const access: VoucherAccess = { companyId: "c" as CompanyId, userId: "u" as UserId, country: "PE", companyName: "Kira" };
const input: IssueInStoreVoucherInput = { orderId: "o" as OrderId, documentId: "d" as SaleDocumentId, voucher: { kind: "sales_note" }, customerName: "Ana" };
const sale = { orderId: input.orderId, number: 1042, total: { amount: 94, currency: "PEN" as const } };
const refused = (code: "ORDER_HAS_SALES_NOTE" | "DOCUMENT_ID_CONFLICT" | "ORDER_CHANGED") => err({ code, message: code } as VoucherIssueError);

function deps(overrides: Partial<IssueInStoreVoucherDependencies> = {}) {
  return { readSale: vi.fn(async () => ok(sale)), preview: vi.fn(async () => ok({ digest: "digest" })), issue: vi.fn(async () => ok({})), ...overrides } satisfies IssueInStoreVoucherDependencies;
}

test("a voucher is issued with the digest previewed in the same request", async () => {
  const used = deps();
  expect(await issueInStoreVoucher(input, access, used)).toEqual(ok(null));
  expect(used.issue).toHaveBeenCalledWith({ ...input, expectedDigest: "digest" }, access);
  const changed = deps({ issue: vi.fn().mockResolvedValueOnce(refused("ORDER_CHANGED")).mockResolvedValueOnce(ok({})) });
  expect(await issueInStoreVoucher(input, access, changed)).toEqual(ok(null));
  expect(changed.preview).toHaveBeenCalledTimes(2);
});

test("a repeated voucher request answers the document already stored", async () => {
  const used = deps({ preview: vi.fn(async () => refused("ORDER_HAS_SALES_NOTE")) });
  expect(await issueInStoreVoucher(input, access, used)).toEqual(ok(null));
  expect(used.issue).toHaveBeenCalledWith({ ...input, expectedDigest: "" }, access);
});

test("a refused preview returns its own refusal when no document has that id", async () => {
  const used = deps({ preview: vi.fn(async () => refused("ORDER_HAS_SALES_NOTE")), issue: vi.fn(async () => refused("ORDER_CHANGED")) });
  expect(await issueInStoreVoucher(input, access, used)).toEqual(refused("ORDER_HAS_SALES_NOTE"));
  expect(used.preview).toHaveBeenCalledTimes(1);
});

test("a refused preview answers the persistence error when the stored document cannot be read", async () => {
  const unavailable = err({ code: "PERSISTENCE_UNAVAILABLE", message: "Database unavailable" } as VoucherIssueError);
  const used = deps({ preview: vi.fn(async () => refused("ORDER_HAS_SALES_NOTE")), issue: vi.fn(async () => unavailable) });
  expect(await issueInStoreVoucher(input, access, used)).toEqual(unavailable);
});

test("an order that is not an in-store sale has no voucher here", async () => {
  const used = deps({ readSale: vi.fn(async () => ok(null)) });
  const result = await issueInStoreVoucher(input, access, used);
  expect(result.success || result.error.code).toBe("ORDER_NOT_FOUND");
  expect(used.preview).not.toHaveBeenCalled();
  expect(used.issue).not.toHaveBeenCalled();
});
