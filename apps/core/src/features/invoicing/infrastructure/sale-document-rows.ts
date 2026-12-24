import { Prisma } from "@prisma/client";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { currencies, type Currency, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import { buyerDocumentTypes, taxDocumentKinds, type EstablishmentCode, type TaxBuyer, type TaxSnapshot, type DocumentNumber, type TaxTotals, type Series, type TaxId } from "@core/src/features/invoicing/domain/sale-document";
import type { SalesNoteSnapshot } from "@core/src/features/invoicing/domain/sales-note";
import type { InvalidStoredData } from "@core/src/features/invoicing/application/seller-access";

const moneySchema = z.strictObject({ amount: z.number(), currency: z.enum(currencies) });
const buyerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("anonymous") }),
  z.strictObject({ kind: z.literal("person"), document: z.strictObject({ type: z.enum(buyerDocumentTypes), number: z.string() }), name: z.string() }),
  z.strictObject({ kind: z.literal("business"), taxId: z.string(), legalName: z.string(), address: z.string().nullable() }),
]);
const lineSchema = z.strictObject({
  description: z.string(), unit: z.enum(["product", "service"]), quantity: z.number(), unitPrice: moneySchema, total: moneySchema, base: moneySchema, tax: moneySchema, code: z.string().nullable(),
  productDiscount: moneySchema.optional(), orderDiscountShare: moneySchema.optional(),
});
const totalsSchema = z.strictObject({ taxable: moneySchema, tax: moneySchema, total: moneySchema });
/** Strict schema of `SaleDocument.document`, on write and on read. */
export const documentSchema = z.strictObject({
  kind: z.enum(taxDocumentKinds), series: z.string(), number: z.number().int(), issuedOn: z.string(),
  issuer: z.strictObject({ taxId: z.string(), legalName: z.string(), tradeName: z.string().nullable(), address: z.string(), establishmentCode: z.string() }),
  buyer: buyerSchema, lines: z.array(lineSchema), totals: totalsSchema, currency: z.enum(currencies), payment: z.literal("cash"),
});
export const documentJson = (document: TaxSnapshot): Prisma.InputJsonValue => documentSchema.parse(document);

export type SaleDocumentRow = Prisma.SaleDocumentGetPayload<Record<string, never>>;

const invalid = (message: string): Result<never, InvalidStoredData> => err({ code: "INVALID_STORED_DATA", message });
const moneyOf = (value: Prisma.Decimal | number | string, currency: Currency): Money => ({ amount: Number(value), currency });
/** The amounts of a tax document. `null` for a sales note's missing split, which a boleta or factura never has (`SaleDocument_amounts_check`): the caller reads it as invalid stored data. */
export function totalsOf(row: Readonly<{ taxableAmount: unknown; taxAmount: unknown; totalAmount: unknown }>, currency: Currency): TaxTotals | null {
  if (row.taxableAmount === null || row.taxAmount === null || row.totalAmount === null) return null;
  return { taxable: moneyOf(row.taxableAmount as number, currency), tax: moneyOf(row.taxAmount as number, currency), total: moneyOf(row.totalAmount as number, currency) };
}

export function documentFromJson(value: unknown): Result<TaxSnapshot, InvalidStoredData> {
  const parsed = documentSchema.safeParse(value);
  if (!parsed.success) return invalid("Invalid stored sale document document");
  const document = parsed.data;
  return ok({ ...document, series: document.series as Series, number: document.number as DocumentNumber,
    issuer: { taxId: document.issuer.taxId as TaxId, legalName: document.issuer.legalName, tradeName: document.issuer.tradeName, address: document.issuer.address,
      establishmentCode: document.issuer.establishmentCode as EstablishmentCode },
    buyer: document.buyer as TaxBuyer });
}

export function buyerFromJson(value: unknown): Result<TaxBuyer, InvalidStoredData> {
  const parsed = buyerSchema.safeParse(value);
  return parsed.success ? ok(parsed.data as TaxBuyer) : invalid("Invalid stored sale document buyer");
}

const salesNoteLineSchema = z.strictObject({ description: z.string(), quantity: z.number(), unitPrice: moneySchema, total: moneySchema,
  productDiscount: moneySchema.optional(), orderDiscountShare: moneySchema.optional() });
/** Strict schema of `SaleDocument.document` for a nota de venta, on write and on read. */
export const salesNoteDocumentSchema = z.strictObject({
  series: z.string(), number: z.number().int(), issuedOn: z.string(),
  issuer: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("fiscal"), name: z.string(), taxId: z.string(), address: z.string() }),
    z.strictObject({ kind: z.literal("company"), name: z.string() }),
  ]),
  customerName: z.string().nullable(), lines: z.array(salesNoteLineSchema), total: moneySchema, currency: z.enum(currencies),
});
export const salesNoteDocumentJson = (snapshot: SalesNoteSnapshot): Prisma.InputJsonValue => salesNoteDocumentSchema.parse(snapshot);

export function salesNoteSnapshotFromJson(value: unknown): Result<SalesNoteSnapshot, InvalidStoredData> {
  const parsed = salesNoteDocumentSchema.safeParse(value);
  if (!parsed.success) return invalid("Invalid stored sales note document");
  const document = parsed.data;
  return ok({ ...document, series: document.series as Series, number: document.number as DocumentNumber,
    issuer: document.issuer.kind === "fiscal" ? { ...document.issuer, taxId: document.issuer.taxId as TaxId } : document.issuer });
}
