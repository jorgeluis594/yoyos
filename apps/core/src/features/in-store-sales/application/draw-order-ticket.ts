import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId, UserId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { PrintableSaleDocument } from "@core/src/features/invoicing/application/printable-sale-document";
import { plainDocument, ticketContent, type TicketBranch, type TicketContent, type TicketWording } from "@core/src/features/in-store-sales/application/ticket-content";

export type TicketAccess = Readonly<{ companyId: CompanyId; userId: UserId; country: string; companyName: string; features: readonly string[] }>;
export type OrderTicket = Readonly<{ bytes: Uint8Array; fileName: string }>;
export type DrawOrderTicketError = Readonly<{ code: "ORDER_NOT_FOUND" | "INVOICING_UNAVAILABLE" | "TICKET_FAILED" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

type Failure = Readonly<{ code: string; message: string }>;
export type DrawOrderTicketDependencies = Readonly<{
  findOrder: (id: OrderId, access: TicketAccess) => Promise<Result<OrderAggregate, Failure>>;
  findUserNames: (ids: readonly string[]) => Promise<Result<ReadonlyMap<string, string>, Failure>>;
  /** The order's boleta, factura or nota de venta; `null` when it has none. */
  readPrintableDocument: (orderId: OrderId, access: TicketAccess) => Promise<Result<PrintableSaleDocument | null, Failure>>;
  /** Name, address and phone of the branch of the order; `null` with the feature off. */
  findTicketBranch: (orderId: OrderId, access: TicketAccess) => Promise<Result<TicketBranch | null, Failure>>;
  draw: (content: TicketContent, issuedAt: Date) => Promise<Result<Uint8Array, Failure>>;
}>;

const passing: readonly string[] = ["ORDER_NOT_FOUND", "INVOICING_UNAVAILABLE", "PERSISTENCE_UNAVAILABLE", "INVALID_STORED_DATA"];
const failureOf = ({ code, message }: Failure): DrawOrderTicketError =>
  ({ code: passing.includes(code) ? code as DrawOrderTicketError["code"] : "TICKET_FAILED", message });

/** The 80 mm ticket of an in-store sale, drawn from what is stored each time. */
export async function drawOrderTicket(input: Readonly<{ orderId: OrderId }>, access: TicketAccess, wording: TicketWording,
  deps: DrawOrderTicketDependencies): Promise<Result<OrderTicket, DrawOrderTicketError>> {
  const found = await deps.findOrder(input.orderId, access);
  if (!found.success) return err(failureOf(found.error));
  const order = found.data;
  if (!order.inStore) return err({ code: "ORDER_NOT_FOUND", message: "Order not found" });
  const names = order.sellerId ? await deps.findUserNames([order.sellerId]) : ok(new Map<string, string>());
  if (!names.success) return err(failureOf(names.error));
  const document = await deps.readPrintableDocument(order.id, access);
  if (!document.success) return err(failureOf(document.error));
  const branch = await deps.findTicketBranch(order.id, access);
  if (!branch.success) return err(failureOf(branch.error));
  const content = ticketContent(order, { document: document.data ?? plainDocument(order, access.companyName, wording),
    sellerName: order.sellerId ? names.data.get(order.sellerId) ?? null : null, branch: branch.data }, wording);
  const drawn = await deps.draw(content, order.createdAt);
  return drawn.success ? ok({ bytes: drawn.data, fileName: `ticket-${order.number}.pdf` }) : err({ code: "TICKET_FAILED", message: drawn.error.message });
}
