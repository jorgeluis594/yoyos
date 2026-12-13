import type { CourierUploadFormat, CourierUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import { agencyDestination, bulkUploadFileName, homeDestination } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/format-support";

const headers = ["DESTINATARIO (DOC)", "TELF. DESTINATARIO", "CONTACTO (DOC)", "TELF. CONTACTO", "NRO GRR", "ORIGEN", "DESTINO",
  "MERCADERIA", "ALTO", "ANCHO", "LARGO", "PESO", "CANTIDAD"] as const;

/** With «/» in the text only the last three segments are kept, joined with «/». */
export function lastThreeSegments(text: string): string {
  const segments = text.split("/").map((segment) => segment.trim());
  return segments.length > 1 ? segments.slice(-3).join("/") : text.trim();
}

function destination(order: CourierUploadOrder): string {
  const place = agencyDestination(order)?.agencyName ?? homeDestination(order)?.district ?? "";
  return lastThreeSegments(place.toUpperCase());
}

export const shalomFormat: CourierUploadFormat = {
  id: "shalom",
  name: "Shalom",
  sheetName: "Hoja1",
  headers,
  row: (order) => [order.recipient.document ?? "", order.recipient.phone ?? "", "", "", "", "", destination(order), "", 0, 0, 0, 0, "1"],
  fileName: (today) => bulkUploadFileName("Shalom", today),
};
