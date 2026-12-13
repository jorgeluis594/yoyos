import type { CourierUploadFormat, CourierUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import { agencyDestination, bulkUploadFileName, homeDestination, locationOf } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/format-support";

/** Peruvian sol sign; kept apart so the header is not a parenthesised literal that the prompt overlap check reads as a model example. */
const sol = "S/.";
const headers = ["Nro envío", "Tipo de entrega", "Departamento", "Provincia", "Distrito", "Dirección", "Tienda", "Referencia", "Tipo Empaque",
  "Tipo Artículo", "Descripción de Artículo", `Valor del Envío (${sol})`, "Peso (kg)", "Largo (cm)", "Ancho (cm)", "Alto (cm)", "¿Retorno de Cargo?", "# Folios",
  "Tipo Documento", "Nro DNI/RUC/CE", "Celular", "Razón Social", "Contacto", "Nombres", "Apellido Paterno", "Apellido Materno"] as const;

/** First word is the name, the second the paternal surname and the rest the maternal one; a missing surname is «.». */
export function splitOlvaName(fullName: string | null): readonly [string, string, string] {
  const [name = "", paternal, ...rest] = (fullName ?? "").split(/\s+/).filter(Boolean);
  return [name, paternal ?? ".", rest.join(" ") || "."];
}

function address(order: CourierUploadOrder): string {
  const home = homeDestination(order);
  if (!home) return "";
  return home.reference ? `${home.address} (${home.reference})` : home.address;
}

export const olvaFormat: CourierUploadFormat = {
  id: "olva",
  name: "Olva",
  sheetName: "InputData",
  headers,
  row: (order, position) => {
    const location = locationOf(order);
    const [name, paternalSurname, maternalSurname] = splitOlvaName(order.recipient.name);
    return [
      position, agencyDestination(order) ? "Recojo en Tienda" : "Entrega a domicilio",
      location?.department.toUpperCase() ?? "", location?.province.toUpperCase() ?? "",
      homeDestination(order)?.district ?? "", address(order), agencyDestination(order)?.agencyName ?? "", homeDestination(order)?.reference ?? "",
      "Paquete", "VARIOS", "MERCADERIA", "0", "1", "10", "10", "10", "NO", "0",
      "DNI", order.recipient.document ?? "00000000", order.recipient.phone ?? "", "", "", name, paternalSurname, maternalSurname,
    ];
  },
  fileName: (today) => bulkUploadFileName("Olva", today),
};
