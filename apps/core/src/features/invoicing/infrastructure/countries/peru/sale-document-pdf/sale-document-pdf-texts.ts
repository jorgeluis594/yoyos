import type { BuyerDocumentType, TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";

/** The legal texts of Peru's printed document. They belong to the document's country, not to the user's language, so they are not part of the app's i18n. */
export const saleDocumentPdfTexts = {
  title: { consumer: "BOLETA DE VENTA ELECTRÓNICA", business: "FACTURA ELECTRÓNICA" } satisfies Record<TaxDocumentKind, string>,
  footer: { consumer: "Representación impresa de la boleta de venta electrónica.", business: "Representación impresa de la factura electrónica." } satisfies Record<TaxDocumentKind, string>,
  taxId: "RUC",
  issueDate: "Fecha de emisión",
  currency: "Moneda: Soles",
  payment: "Forma de pago: Contado",
  anonymousBuyer: "Clientes Varios",
  buyerName: "Cliente",
  buyerLegalName: "Razón social",
  buyerAddress: "Dirección",
  documentType: { national_id: "DNI", foreign_id: "CE", passport: "Pasaporte" } satisfies Record<BuyerDocumentType, string>,
  columns: { quantity: "Cant.", unit: "Unidad", description: "Descripción", unitPrice: "P. unit.", amount: "Importe" },
  units: { product: "Unidad", service: "Servicio" },
  discount: "Descuento",
  taxable: "Op. gravada",
  tax: "IGV (18 %)",
  total: "Total",
  inWords: "Son",
  hash: "Hash",
  qr: "Código QR",
  currencySymbol: "S/",
  salesNote: { title: "NOTA DE VENTA", footer: "Este documento no es un comprobante de pago.", publicCustomer: "Público general", customer: "Cliente" },
} as const;
