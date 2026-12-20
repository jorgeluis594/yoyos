import type { DrawSalesNotePdf } from "@core/src/features/invoicing/application/download-sale-document-file";
import { drawPdfContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/draw-sale-document-pdf";
import { salesNotePdfContent } from "@core/src/features/invoicing/infrastructure/countries/peru/sale-document-pdf/sale-document-pdf-content";

/** The Peru nota de venta: the same A4 drawing as the boleta, from the frozen copy, without a tax breakdown, QR or hash. */
export const drawSalesNotePdf: DrawSalesNotePdf = ({ note }) => drawPdfContent(`${note.series}-${note.number}`, note.issuedOn, salesNotePdfContent(note));
