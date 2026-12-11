import type { DispatchDate } from "@shared/dispatch-date";
import type { CourierUploadFormat } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import { bulkUploadFileName, homeDestination } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/format-support";

const headers = ["CARGA", "TIPO DE VENTA (SELECCIONE SOLO DEL LISTADO)", "NOMBRE DEL DESTINATARIO", "TELEFONO DESTINATARIO 9 DIGITOS",
  "DISTRITO (SELECCIONE SOLO DEL LISTADO)", "DIRECCION DE ENTREGA", "COORDENADAS DE LA DIRECCIÓN", "FECHA DE ENTREGA (DIA/MES/AÑO)", "DETALLE DEL PRODUCTO",
  "MONTO A COBRAR (decimales se separan con punto . )", "FORMA DE PAGO", "OBSERVACION"] as const;

/** The district without what follows the opening parenthesis. */
export function districtBeforeParenthesis(district: string): string {
  return district.split("(")[0].trim();
}

/** `YYYY-MM-DD` to `dd/mm/yyyy`. */
export function dayMonthYear(date: DispatchDate): string {
  const [year, month, day] = date.split("-");
  return `${day}/${month}/${year}`;
}

export const dinsidesFormat: CourierUploadFormat = {
  id: "dinsides",
  name: "Dinsides",
  sheetName: "PEDIDOS",
  headers,
  row: (order) => {
    const home = homeDestination(order);
    return ["CARGAR", "", order.recipient.name ?? "", order.recipient.phone ?? "", home ? districtBeforeParenthesis(home.district) : "", home?.address ?? "", "",
      order.scheduledDispatchDate ? dayMonthYear(order.scheduledDispatchDate) : "", "", "0.00", "", home?.reference ?? ""];
  },
  fileName: (today) => bulkUploadFileName("Dinsides", today),
};
