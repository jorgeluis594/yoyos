import type { SaleVoucher, VoucherOptions } from "@shared/in-store-sale";

type CustomerDocument = Readonly<{ type: string; number: string }>;
type CustomerBilling = Readonly<{ documentType: string; number: string; name: string; address: string | null }>;
/** The fields of a sale's customer that the voucher reads; the web and the app have their own drafts. */
export type VoucherCustomer =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "picked"; name: string; document: CustomerDocument | null; lastBilling: CustomerBilling | null }>
  | Readonly<{ kind: "new"; name: string; document: CustomerDocument | null }>
  | Readonly<{ kind: "copy"; name: string }>;

export type VoucherKind = SaleVoucher["kind"];
export type ConsumerFields = Extract<SaleVoucher, { kind: "consumer" }>["buyer"];
export type BusinessFields = Extract<SaleVoucher, { kind: "business" }>["buyer"];

/** What the person chose and typed for this sale; `null` is what nobody touched, so it follows the business and the customer. */
export type VoucherInput = Readonly<{ kind: VoucherKind | null; consumer: ConsumerFields | null; business: BusinessFields | null }>;
export const untouchedVoucher: VoucherInput = { kind: null, consumer: null, business: null };

export function offeredKinds(options: VoucherOptions): readonly VoucherKind[] {
  switch (options) {
    case "all": return ["sales_note", "consumer", "business", "none"];
    case "sales_note_only": return ["sales_note", "none"];
    case "unavailable": return [];
  }
}

/** The chosen kind, else the last one used in this browser, else a nota de venta; `none` where nothing is offered. */
export function voucherKindOf(chosen: VoucherKind | null, options: VoucherOptions, remembered: VoucherKind | null): VoucherKind {
  const offered = offeredKinds(options);
  return [chosen, remembered, "sales_note" as const].find((kind): kind is VoucherKind => kind !== null && offered.includes(kind)) ?? "none";
}

/** Factura is not remembered: it asks for a RUC, so it is chosen each time. */
export const rememberedKinds: readonly VoucherKind[] = ["sales_note", "consumer", "none"];

/** The fields start with the customer's billing data, or their document, when it matches the voucher. */
export function prefilled(customer: VoucherCustomer): Readonly<{ consumer: ConsumerFields; business: BusinessFields }> {
  const billing = customer.kind === "picked" ? customer.lastBilling : null;
  const document = customer.kind === "picked" || customer.kind === "new" ? customer.document : null;
  const name = customer.kind === "none" ? "" : customer.name;
  const consumer: ConsumerFields = billing && billing.documentType !== "tax_id" ? { documentType: billing.documentType, documentNumber: billing.number, name: billing.name }
    : document ? { documentType: document.type, documentNumber: document.number, name }
    : { documentType: "national_id", documentNumber: "", name: "" };
  const business: BusinessFields = billing?.documentType === "tax_id" ? { taxId: billing.number, legalName: billing.name, address: billing.address ?? "" }
    : { taxId: "", legalName: "", address: "" };
  return { consumer, business };
}

export function voucherRequestOf(kind: VoucherKind, input: VoucherInput, customer: VoucherCustomer): SaleVoucher {
  const fields = prefilled(customer);
  if (kind === "consumer") return { kind, buyer: input.consumer ?? fields.consumer };
  if (kind === "business") return { kind, buyer: input.business ?? fields.business };
  return { kind };
}
