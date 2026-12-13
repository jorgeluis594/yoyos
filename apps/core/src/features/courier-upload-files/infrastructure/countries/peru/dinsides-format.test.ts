import { describe, expect, test } from "vitest";
import { dinsidesFormat } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/dinsides-format";
import { agencyUploadOrder, dispatchDate, homeUploadOrder, noDestinationUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-fixtures";

const cell = (order: Parameters<typeof dinsidesFormat.row>[0], header: string) => dinsidesFormat.row(order, 1)[dinsidesFormat.headers.indexOf(header)];
const district = "DISTRITO (SELECCIONE SOLO DEL LISTADO)";
const deliveryDate = "FECHA DE ENTREGA (DIA/MES/AÑO)";

describe("dinsidesFormat", () => {
  test("dinsides format has sheet PEDIDOS and its twelve headers in the exact order", () => {
    expect(dinsidesFormat.sheetName).toBe("PEDIDOS");
    expect(dinsidesFormat.headers).toEqual(["CARGA", "TIPO DE VENTA (SELECCIONE SOLO DEL LISTADO)", "NOMBRE DEL DESTINATARIO", "TELEFONO DESTINATARIO 9 DIGITOS",
      district, "DIRECCION DE ENTREGA", "COORDENADAS DE LA DIRECCIÓN", deliveryDate, "DETALLE DEL PRODUCTO", "MONTO A COBRAR (decimales se separan con punto . )",
      "FORMA DE PAGO", "OBSERVACION"]);
  });

  test("dinsides writes CARGAR and the text 0.00 as amount to collect", () => {
    const order = homeUploadOrder();
    expect(cell(order, "CARGA")).toBe("CARGAR");
    expect(cell(order, "MONTO A COBRAR (decimales se separan con punto . )")).toBe("0.00");
    expect(cell(order, "NOMBRE DEL DESTINATARIO")).toBe("Juan Pérez Rojas");
    expect(cell(order, "TELEFONO DESTINATARIO 9 DIGITOS")).toBe("987654321");
    for (const header of ["TIPO DE VENTA (SELECCIONE SOLO DEL LISTADO)", "COORDENADAS DE LA DIRECCIÓN", "DETALLE DEL PRODUCTO", "FORMA DE PAGO"]) expect(cell(order, header)).toBe("");
  });

  test("dinsides district drops everything from the opening parenthesis", () => {
    expect(cell(homeUploadOrder({ district: "Ate (Vitarte)" }), district)).toBe("Ate");
    expect(cell(homeUploadOrder({ district: "Miraflores" }), district)).toBe("Miraflores");
    expect(cell(homeUploadOrder(), "DIRECCION DE ENTREGA")).toBe("Av. Arequipa 123");
  });

  test("dinsides leaves district and address empty for agency and unassigned orders", () => {
    for (const order of [agencyUploadOrder(), noDestinationUploadOrder()]) {
      expect(cell(order, district)).toBe("");
      expect(cell(order, "DIRECCION DE ENTREGA")).toBe("");
      expect(cell(order, "OBSERVACION")).toBe("");
    }
  });

  test("dinsides writes the scheduled dispatch date as dd/mm/yyyy and leaves it empty when there is none", () => {
    expect(cell(homeUploadOrder({}, { scheduledDispatchDate: dispatchDate("2026-12-09") }), deliveryDate)).toBe("09/12/2026");
    expect(cell(homeUploadOrder(), deliveryDate)).toBe("");
  });

  test("dinsides puts the reference in the observation column", () => {
    expect(cell(homeUploadOrder({ reference: "Puerta azul" }), "OBSERVACION")).toBe("Puerta azul");
  });
});
