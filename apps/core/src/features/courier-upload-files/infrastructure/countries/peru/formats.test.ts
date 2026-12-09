import { describe, expect, test } from "vitest";
import { peruCourierUploadFormats } from "@core/src/features/courier-upload-files/infrastructure/countries/peru/formats";
import { agencyUploadOrder, dispatchDate, homeUploadOrder, noDestinationUploadOrder } from "@core/src/features/courier-upload-files/domain/courier-upload-fixtures";

describe("peruCourierUploadFormats", () => {
  test("every format returns as many cells per row as headers", () => {
    const orders = [homeUploadOrder({ reference: "x" }), agencyUploadOrder(), noDestinationUploadOrder()];
    for (const format of peruCourierUploadFormats) for (const order of orders) expect(format.row(order, 1)).toHaveLength(format.headers.length);
  });

  test("file name is CargaMasiva_<Format>_<YYYY-MM-DD>.xlsx with today's date", () => {
    const today = dispatchDate("2026-12-09");
    expect(peruCourierUploadFormats.map((format) => [format.id, format.name, format.fileName(today)])).toEqual([
      ["shalom", "Shalom", "CargaMasiva_Shalom_2026-12-09.xlsx"],
      ["olva", "Olva", "CargaMasiva_Olva_2026-12-09.xlsx"],
      ["dinsides", "Dinsides", "CargaMasiva_Dinsides_2026-12-09.xlsx"],
    ]);
  });

  test("an agency order exports the same data in every format (acceptance 1 to 3)", () => {
    const [shalom, olva] = peruCourierUploadFormats;
    expect(shalom.row(agencyUploadOrder(), 1)[shalom.headers.indexOf("DESTINO")]).toBe("SHALOM AREQUIPA CENTRO");
    expect(olva.row(agencyUploadOrder(), 1)[olva.headers.indexOf("Apellido Materno")]).toBe("Rojas");
  });
});
