import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChargedSale, InStoreSaleAccess } from "@core/src/features/in-store-sales/application/charge-in-store-sale";
import type { VoucherChoice } from "@core/src/features/invoicing/application/voucher-check";
import type { PreviewSaleDocumentError } from "@core/src/features/invoicing/application/preview-sale-document";
import type { PreviewSalesNoteError } from "@core/src/features/invoicing/application/preview-sales-note";
import type { IssueSaleDocumentError } from "@core/src/features/invoicing/application/issue-sale-document";
import type { IssueSalesNoteError } from "@core/src/features/invoicing/application/issue-sales-note";
import type { SaleDocumentId } from "@core/src/features/invoicing/domain/sale-document";
import type { OrderId } from "@core/src/features/orders/domain/order";

export type VoucherAccess = InStoreSaleAccess & Readonly<{ companyName: string }>;
export type IssueInStoreVoucherInput = Readonly<{ orderId: OrderId; documentId: SaleDocumentId; voucher: Exclude<VoucherChoice, { kind: "none" }>; customerName: string }>;
export type VoucherIssueError = PreviewSaleDocumentError | PreviewSalesNoteError | IssueSaleDocumentError | IssueSalesNoteError
  | Readonly<{ code: "INVOICING_MISCONFIGURED"; message: string }>;
type ReadError = Readonly<{ code: "ORDER_NOT_FOUND" | "INVALID_ORDER" | "PERSISTENCE_UNAVAILABLE"; message: string }>;

export type IssueInStoreVoucherDependencies = Readonly<{
  /** Only in-store sales: any other order is ORDER_NOT_FOUND. */
  readSale: (orderId: OrderId, access: VoucherAccess) => Promise<Result<ChargedSale | null, ReadError>>;
  preview: (input: IssueInStoreVoucherInput, access: VoucherAccess) => Promise<Result<Readonly<{ digest: string }>, VoucherIssueError>>;
  issue: (input: IssueInStoreVoucherInput & Readonly<{ expectedDigest: string }>, access: VoucherAccess) => Promise<Result<unknown, VoucherIssueError>>;
}>;

async function previewAndIssue(input: IssueInStoreVoucherInput, access: VoucherAccess, deps: IssueInStoreVoucherDependencies): Promise<Result<unknown, VoucherIssueError>> {
  const previewed = await deps.preview(input, access);
  if (previewed.success) return deps.issue({ ...input, expectedDigest: previewed.data.digest }, access);
  if (previewed.error.code === "PERSISTENCE_UNAVAILABLE") return previewed;
  // An empty digest never equals a real one: this can only answer the document already stored with this id, or a refusal.
  const stored = await deps.issue({ ...input, expectedDigest: "" }, access);
  // Unread, the document may be there: a refusal would look final, so the app must repeat the request with its id.
  return stored.success || stored.error.code === "PERSISTENCE_UNAVAILABLE" ? stored : previewed;
}

/** The voucher of a recorded in-store sale in one request, which answers the same document when it is repeated. */
export async function issueInStoreVoucher(input: IssueInStoreVoucherInput, access: VoucherAccess,
  deps: IssueInStoreVoucherDependencies): Promise<Result<null, VoucherIssueError>> {
  const sale = await deps.readSale(input.orderId, access);
  if (!sale.success) return err(sale.error.code === "INVALID_ORDER" ? { code: "INVALID_STORED_DATA", message: sale.error.message } : { code: sale.error.code, message: sale.error.message });
  if (!sale.data) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  let issued = await previewAndIssue(input, access, deps);
  if (!issued.success && issued.error.code === "ORDER_CHANGED") issued = await previewAndIssue(input, access, deps);
  return issued.success ? ok(null) : issued;
}
