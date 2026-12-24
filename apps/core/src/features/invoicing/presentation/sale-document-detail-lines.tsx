import { useTranslation } from "react-i18next";
import type { SaleDocumentPreviewJson } from "@core/src/features/invoicing/presentation/schemas";

type Line = Pick<SaleDocumentPreviewJson["lines"][number], "description" | "quantity" | "unitPrice" | "total" | "productDiscount" | "orderDiscountShare">;

const cents = (value: number) => Math.round(value * 100);

/** The «Detalle» of the issue dialogs: each line with its regular price, what was taken off and its amount. `quantityKey` is each dialog's own text. */
export function SaleDocumentDetailLines({ lines, quantityKey, money }: Readonly<{
  lines: readonly Line[]; quantityKey: "saleDocument.dialog.lineQuantity" | "saleDocument.salesNoteDialog.lineQuantity"; money: (amount: number) => string;
}>) {
  const { t } = useTranslation();
  return <ul className="divide-y">{lines.map((line, index) => <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
    <span className="min-w-0 flex-1">{line.description}</span>
    <span className="text-sm text-muted-foreground tabular-nums">{t(quantityKey, { quantity: line.quantity, price: money(line.unitPrice) })}</span>
    <span className="tabular-nums">{money((cents(line.total) + cents(line.orderDiscountShare ?? 0)) / 100)}</span>
    {line.productDiscount ? <span className="basis-full text-sm text-muted-foreground tabular-nums">{t("saleDocument.lineDiscount", { amount: money(line.productDiscount) })}</span> : null}
  </li>)}</ul>;
}

/** The order discount's own row, the shares of the lines added; nothing without one. It goes first in the dialog's totals. */
export function OrderDiscountRow({ lines, money }: Readonly<{ lines: readonly Line[]; money: (amount: number) => string }>) {
  const { t } = useTranslation();
  const discount = lines.reduce((sum, line) => sum + cents(line.orderDiscountShare ?? 0), 0);
  return discount === 0 ? null : <div className="flex justify-between"><dt>{t("saleDocument.orderDiscount")}</dt><dd className="tabular-nums">−{money(discount / 100)}</dd></div>;
}
