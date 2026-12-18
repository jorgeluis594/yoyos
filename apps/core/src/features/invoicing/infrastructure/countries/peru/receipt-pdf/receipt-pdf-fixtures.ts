import type { ReceiptDocument, ReceiptLine, ReceiptNumber, Series, TaxId, EstablishmentCode } from "@core/src/features/invoicing/domain/receipt";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });

export const sampleLine = (description: string, total = 89): ReceiptLine =>
  ({ description, unit: "product", quantity: 1, unitPrice: pen(total), total: pen(total), base: pen(Number((total / 1.18).toFixed(2))), tax: pen(Number((total - total / 1.18).toFixed(2))), code: null });

/** Boleta B001-124 of S/ 89.00 for Carla Rojas, as the PDF tests draw it. */
export const sampleDocument = (overrides: Partial<ReceiptDocument> = {}): ReceiptDocument => ({
  receiptKind: "consumer", series: "B001" as Series, number: 124 as ReceiptNumber, issuedOn: "2026-12-18",
  issuer: { taxId: "20601234567" as TaxId, legalName: "Kira Store SAC", tradeName: "Kira Store", address: "Av. Larco 123, Miraflores", establishmentCode: "0000" as EstablishmentCode },
  buyer: { kind: "person", document: { type: "national_id", number: "45678912" }, name: "Carla Rojas" },
  lines: [sampleLine("Traje de Príncipe Azul · Talla M")], totals: { taxable: pen(75.42), tax: pen(13.58), total: pen(89) }, currency: "PEN", payment: "cash", ...overrides,
});
