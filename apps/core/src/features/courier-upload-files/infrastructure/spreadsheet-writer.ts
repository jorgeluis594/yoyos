import ExcelJS from "exceljs";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { SpreadsheetSheet } from "@core/src/features/courier-upload-files/domain/courier-upload-order";
import type { CreateCourierUploadFileError } from "@core/src/features/courier-upload-files/application/create-courier-upload-file";

/** One worksheet: the header row and the data rows. Numbers stay numeric cells and strings stay text cells. */
export async function writeSpreadsheet(sheet: SpreadsheetSheet): Promise<Result<Buffer, CreateCourierUploadFileError>> {
  try {
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet(sheet.name);
    worksheet.addRow([...sheet.headers]);
    for (const row of sheet.rows) worksheet.addRow([...row]);
    return ok(Buffer.from(await workbook.xlsx.writeBuffer()));
  } catch {
    return err({ code: "SPREADSHEET_WRITE_FAILED", message: "Unable to write the spreadsheet" });
  }
}
