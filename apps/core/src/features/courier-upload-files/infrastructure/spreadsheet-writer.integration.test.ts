import ExcelJS from "exceljs";
import { describe, expect, test } from "vitest";
import { writeSpreadsheet } from "@core/src/features/courier-upload-files/infrastructure/spreadsheet-writer";

describe("writeSpreadsheet", () => {
  test("writes a workbook that reads back with the sheet name, headers, numeric and text cells", async () => {
    const result = await writeSpreadsheet({ name: "Hoja1", headers: ["NOMBRE", "TELF", "ALTO", "CANTIDAD"], rows: [["Ana", "0987654321", 0, "1"], ["Luis", "", 0, "1"]] });
    if (!result.success) throw new Error(result.error.message);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(result.data as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(["Hoja1"]);
    const sheet = workbook.getWorksheet("Hoja1")!;
    expect(sheet.rowCount).toBe(3);
    expect((sheet.getRow(1).values as unknown[]).slice(1)).toEqual(["NOMBRE", "TELF", "ALTO", "CANTIDAD"]);
    expect(sheet.getRow(2).getCell(2).value).toBe("0987654321");
    expect(sheet.getRow(2).getCell(2).type).toBe(ExcelJS.ValueType.String);
    expect(sheet.getRow(2).getCell(3).value).toBe(0);
    expect(sheet.getRow(2).getCell(3).type).toBe(ExcelJS.ValueType.Number);
    expect(sheet.getRow(2).getCell(4).value).toBe("1");
    expect(sheet.getRow(2).getCell(4).type).toBe(ExcelJS.ValueType.String);
    expect(sheet.getRow(3).getCell(1).value).toBe("Luis");
  });
});
