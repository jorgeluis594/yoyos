import { describe, expect, test } from "vitest";
import { olvaFormat } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/olva-format";
import { agencyUploadOrder, homeUploadOrder, juan, noDestinationUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-fixtures";

const cell = (order: Parameters<typeof olvaFormat.row>[0], header: string, position = 1) => olvaFormat.row(order, position)[olvaFormat.headers.indexOf(header)];
const named = (name: string | null) => homeUploadOrder({}, { recipient: { ...juan, name } });

describe("olvaFormat", () => {
  test("olva format has sheet InputData and its twenty-six headers in the exact order", () => {
    expect(olvaFormat.sheetName).toBe("InputData");
    expect(olvaFormat.headers).toEqual(["Nro envío", "Tipo de entrega", "Departamento", "Provincia", "Distrito", "Dirección", "Tienda", "Referencia", "Tipo Empaque",
      "Tipo Artículo", "Descripción de Artículo", "Valor del Envío (S/.)", "Peso (kg)", "Largo (cm)", "Ancho (cm)", "Alto (cm)", "¿Retorno de Cargo?", "# Folios",
      "Tipo Documento", "Nro DNI/RUC/CE", "Celular", "Razón Social", "Contacto", "Nombres", "Apellido Paterno", "Apellido Materno"]);
  });

  test("olva numbers shipments by position in the file", () => {
    expect(cell(homeUploadOrder(), "Nro envío", 1)).toBe(1);
    expect(cell(homeUploadOrder(), "Nro envío", 7)).toBe(7);
  });

  test("olva agency order is store pickup with the agency name and no district or address", () => {
    const order = agencyUploadOrder();
    expect(cell(order, "Tipo de entrega")).toBe("Recojo en Tienda");
    expect(cell(order, "Tienda")).toBe("Shalom Arequipa Centro");
    expect(cell(order, "Distrito")).toBe("");
    expect(cell(order, "Dirección")).toBe("");
    expect(cell(order, "Referencia")).toBe("");
    expect(olvaFormat.row(order, 1)).toHaveLength(26);
  });

  test("olva home order joins the address and the reference in parentheses", () => {
    const order = homeUploadOrder({ reference: "Puerta azul" });
    expect(cell(order, "Tipo de entrega")).toBe("Entrega a domicilio");
    expect(cell(order, "Distrito")).toBe("Miraflores");
    expect(cell(order, "Dirección")).toBe("Av. Arequipa 123 (Puerta azul)");
    expect(cell(order, "Referencia")).toBe("Puerta azul");
    expect(cell(order, "Tienda")).toBe("");
    expect(cell(homeUploadOrder(), "Dirección")).toBe("Av. Arequipa 123");
  });

  test("olva pickup and unassigned orders are home delivery with empty location and address", () => {
    const order = noDestinationUploadOrder();
    expect(cell(order, "Tipo de entrega")).toBe("Entrega a domicilio");
    for (const header of ["Distrito", "Dirección", "Tienda", "Referencia"]) expect(cell(order, header)).toBe("");
  });

  test("olva takes department and province from the home destination or the agency location", () => {
    expect(cell(homeUploadOrder({ department: "Cusco", province: "La Convención" }), "Departamento")).toBe("CUSCO");
    expect(cell(homeUploadOrder({ department: "Cusco", province: "La Convención" }), "Provincia")).toBe("LA CONVENCIÓN");
    expect(cell(agencyUploadOrder(), "Departamento")).toBe("AREQUIPA");
    expect(cell(agencyUploadOrder(), "Provincia")).toBe("AREQUIPA");
  });

  test("olva leaves department and province empty for an order with no destination", () => {
    expect(cell(noDestinationUploadOrder(), "Departamento")).toBe("");
    expect(cell(noDestinationUploadOrder(), "Provincia")).toBe("");
  });

  test("olva writes its fixed values as text: value 0, weight 1, dimensions 10, folios 0, return NO, document type DNI", () => {
    const order = homeUploadOrder();
    expect(cell(order, "Valor del Envío (S/.)")).toBe("0");
    expect(cell(order, "Peso (kg)")).toBe("1");
    for (const header of ["Largo (cm)", "Ancho (cm)", "Alto (cm)"]) expect(cell(order, header)).toBe("10");
    expect(cell(order, "# Folios")).toBe("0");
    expect(cell(order, "¿Retorno de Cargo?")).toBe("NO");
    expect(cell(order, "Tipo Documento")).toBe("DNI");
    expect(cell(order, "Tipo Empaque")).toBe("Paquete");
    expect(cell(order, "Tipo Artículo")).toBe("VARIOS");
    expect(cell(order, "Descripción de Artículo")).toBe("MERCADERIA");
    expect(cell(order, "Celular")).toBe("987654321");
    expect(cell(order, "Nro DNI/RUC/CE")).toBe("45678912");
    for (const header of ["Razón Social", "Contacto"]) expect(cell(order, header)).toBe("");
  });

  test("olva uses 00000000 when the recipient has no document", () => {
    expect(cell(homeUploadOrder({}, { recipient: { ...juan, document: null } }), "Nro DNI/RUC/CE")).toBe("00000000");
  });

  test("olva splits a one-word name with dots for both surnames", () => {
    const order = named("Juan");
    expect([cell(order, "Nombres"), cell(order, "Apellido Paterno"), cell(order, "Apellido Materno")]).toEqual(["Juan", ".", "."]);
  });

  test("olva splits a two-word name into name and paternal surname with a dot for maternal", () => {
    const order = named("Juan Pérez");
    expect([cell(order, "Nombres"), cell(order, "Apellido Paterno"), cell(order, "Apellido Materno")]).toEqual(["Juan", "Pérez", "."]);
  });

  test("olva splits a name of three or more words keeping the rest as maternal surname", () => {
    const order = named("Juan  Pérez de la  Rojas");
    expect([cell(order, "Nombres"), cell(order, "Apellido Paterno"), cell(order, "Apellido Materno")]).toEqual(["Juan", "Pérez", "de la Rojas"]);
  });
});
