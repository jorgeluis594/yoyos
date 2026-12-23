/** Everything the document prints, already formatted: the drawing only places it. */
export type PrintableSaleDocument = Readonly<{
  /** A nota de venta of a company without a fiscal profile has neither a tax id line nor an address. */
  header: Readonly<{ tradeName: string | null; legalName: string; taxIdLine: string | null; address: string | null; title: string; documentId: string }>;
  meta: readonly string[];
  /** `unit` is `null` for a document without a unit column (the nota de venta). */
  columns: Readonly<{ quantity: string; unit: string | null; description: string; unitPrice: string; amount: string }>;
  /** `note` is what was taken off the line, printed under its description. */
  rows: readonly Readonly<{ quantity: string; unit: string | null; description: string; unitPrice: string; amount: string; note?: string }>[];
  totals: readonly Readonly<{ label: string; value: string; strong: boolean }>[];
  /** The first total is the order discount: the drawing reserves one more row. */
  hasOrderDiscount: boolean;
  inWords: string;
  stamp: Readonly<{ hashLine: string; qr: string }> | null;
  footer: string;
}>;

