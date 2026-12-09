import { describe, expect, test } from "vitest";
import { shalomFormat } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/shalom-format";
import { agencyUploadOrder, homeUploadOrder, juan, noDestinationUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-fixtures";

const column = (header: string) => shalomFormat.headers.indexOf(header);
const cell = (order: Parameters<typeof shalomFormat.row>[0], header: string) => shalomFormat.row(order, 1)[column(header)];

describe("shalomFormat", () => {
  test("shalom format has sheet Hoja1 and its thirteen headers in the exact order", () => {
    expect(shalomFormat.sheetName).toBe("Hoja1");
    expect(shalomFormat.headers).toEqual(["DESTINATARIO (DOC)", "TELF. DESTINATARIO", "CONTACTO (DOC)", "TELF. CONTACTO", "NRO GRR", "ORIGEN", "DESTINO",
      "MERCADERIA", "ALTO", "ANCHO", "LARGO", "PESO", "CANTIDAD"]);
  });

  test("shalom writes the recipient document and phone, empty document when there is none", () => {
    expect(cell(homeUploadOrder(), "DESTINATARIO (DOC)")).toBe("45678912");
    expect(cell(homeUploadOrder(), "TELF. DESTINATARIO")).toBe("987654321");
    expect(cell(homeUploadOrder({}, { recipient: { ...juan, document: null } }), "DESTINATARIO (DOC)")).toBe("");
    expect(cell(noDestinationUploadOrder({ recipient: { name: null, phone: null, document: null } }), "TELF. DESTINATARIO")).toBe("");
  });

  test("shalom destination is the agency name in uppercase, or the district in uppercase for home", () => {
    expect(cell(agencyUploadOrder(), "DESTINO")).toBe("SHALOM AREQUIPA CENTRO");
    expect(cell(homeUploadOrder({ district: "San Isidro" }), "DESTINO")).toBe("SAN ISIDRO");
  });

  test("shalom destination keeps only the last three segments when the name has slashes", () => {
    expect(cell(agencyUploadOrder({ agencyName: "Perú / Lima / Lima / Miraflores" }), "DESTINO")).toBe("LIMA/LIMA/MIRAFLORES");
    expect(cell(agencyUploadOrder({ agencyName: "Lima / Miraflores" }), "DESTINO")).toBe("LIMA/MIRAFLORES");
    expect(cell(homeUploadOrder({ district: "A/B/C/D" }), "DESTINO")).toBe("B/C/D");
  });

  test("shalom destination is empty for an order with no destination", () => {
    expect(cell(noDestinationUploadOrder(), "DESTINO")).toBe("");
  });

  test("shalom dimensions and weight are numeric zero and quantity is the text 1", () => {
    for (const header of ["ALTO", "ANCHO", "LARGO", "PESO"]) expect(cell(homeUploadOrder(), header)).toBe(0);
    expect(cell(homeUploadOrder(), "CANTIDAD")).toBe("1");
    for (const header of ["CONTACTO (DOC)", "TELF. CONTACTO", "NRO GRR", "ORIGEN", "MERCADERIA"]) expect(cell(homeUploadOrder(), header)).toBe("");
  });
});
