import type { DeliveryExtraFee } from "@core/src/features/delivery-settings/domain/delivery-zone";

type ExtraFeeColumns = Readonly<{
  extraFeeName: string | null; extraFeeAmount: { toNumber(): number } | null; extraFeePayment: string | null; priceCurrency: string;
}>;

/** The three fee columns are all null or all set. A partial row stays partial here so the domain parser rejects it. */
export function extraFeeFromColumns(row: ExtraFeeColumns): unknown {
  if (row.extraFeeName === null && row.extraFeeAmount === null && row.extraFeePayment === null) return null;
  return { name: row.extraFeeName, amount: row.extraFeeAmount === null ? null : { amount: row.extraFeeAmount.toNumber(), currency: row.priceCurrency }, payment: row.extraFeePayment };
}

export function extraFeeToColumns(extraFee: DeliveryExtraFee | null) {
  return { extraFeeName: extraFee?.name ?? null, extraFeeAmount: extraFee?.amount.amount ?? null, extraFeePayment: extraFee?.payment ?? null };
}
