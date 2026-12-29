import { salesTimeZone } from "@shared/orders-date";
import { personName } from "@core/src/features/users/person-name-composition";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { PaymentKind } from "@core/src/features/orders/domain/payment";
import type { PrintableSaleDocument } from "@core/src/features/invoicing/application/printable-sale-document";

/** The ticket's own words, in the reader's language. The texts of a boleta, factura or nota de venta come with the document. */
export type TicketTexts = Readonly<{
  sale: string; date: string; quantity: string; description: string; unitPrice: string; amount: string; total: string;
  notReceipt: string; payments: string; attendedBy: string; deletedAccount: string; kinds: Readonly<Record<PaymentKind, string>>;
}>;
export type TicketWording = Readonly<{ texts: TicketTexts; money: (amount: number) => string }>;

/** The branch that sold, as far as the business filled it in. */
export type TicketBranch = Readonly<{ name: string; address: string | null; phone: string | null }>;

/** Everything the ticket prints, already formatted. The amount received and the change are not part of a sale, so they cannot appear. */
export type TicketContent = Readonly<{
  document: PrintableSaleDocument;
  /** Under the business name; empty without a branch. */
  branchLines: readonly string[];
  payments: Readonly<{ title: string; lines: readonly Readonly<{ label: string; value: string }>[] }>;
  attendedBy: string | null;
}>;

type TicketOrder = Pick<OrderAggregate, "number" | "createdAt" | "items" | "total" | "payments">;

const fill = (text: string, values: Readonly<Record<string, string>>) => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");

function attendantName(stored: string, texts: TicketTexts): string {
  const person = personName(stored);
  return person.kind === "known" ? person.name : texts.deletedAccount;
}

/** The document of a sale without voucher: the business, the sale and its lines, saying it is not a receipt. */
export function plainDocument(order: TicketOrder, companyName: string, { texts, money }: TicketWording): PrintableSaleDocument {
  const date = new Intl.DateTimeFormat("es-PE", { timeZone: salesTimeZone, day: "2-digit", month: "2-digit", year: "numeric" }).format(order.createdAt);
  return {
    header: { tradeName: null, legalName: companyName, taxIdLine: null, address: null, title: fill(texts.sale, { number: String(order.number) }), documentId: "" },
    meta: [`${texts.date}: ${date}`],
    columns: { quantity: texts.quantity, unit: null, description: texts.description, unitPrice: texts.unitPrice, amount: texts.amount },
    rows: order.items.map((item) => ({ quantity: String(item.quantity), unit: null, description: [item.productName, Object.values(item.variantAttributes).join(" / ")].filter(Boolean).join(" · "),
      unitPrice: item.unitPrice.amount.toFixed(2), amount: item.subtotal.amount.toFixed(2) })),
    totals: [{ label: texts.total, value: money(order.total.amount), strong: true }],
    hasOrderDiscount: false,
    inWords: "",
    stamp: null,
    footer: texts.notReceipt,
  };
}

export function ticketContent(order: TicketOrder, sale: Readonly<{ document: PrintableSaleDocument; sellerName: string | null; branch?: TicketBranch | null }>, { texts, money }: TicketWording): TicketContent {
  const lines = order.payments.flatMap((payment) => payment.status === "confirmed"
    ? [{ label: payment.paymentMethod?.name ?? texts.kinds[payment.method], value: money(payment.amount.amount) }] : []);
  const branchLines = sale.branch ? [sale.branch.name, sale.branch.address, sale.branch.phone].filter((value): value is string => !!value?.trim()) : [];
  return { document: sale.document, branchLines, payments: { title: texts.payments, lines }, attendedBy: sale.sellerName === null ? null : fill(texts.attendedBy, { name: attendantName(sale.sellerName, texts) }) };
}
