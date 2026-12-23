import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { describe, expect, test } from "vitest";
import { exampleBalance, exampleOrders, exampleTotal, templateColumns, templateFile } from "@landing/src/content/orders-template";

async function load(): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(fileURLToPath(new URL(`../../public${templateFile.path}`, import.meta.url)));
  return workbook;
}

/** The committed file is generated: these checks fail when it was not rebuilt after a change of the content module. */
describe("orders spreadsheet", () => {
  test("has the columns of the content module and formulas for total and balance with the example results", async () => {
    const orders = (await load()).getWorksheet("Pedidos");
    expect((orders?.getRow(1).values as unknown[]).slice(1)).toEqual(templateColumns.map((column) => column.header));
    exampleOrders.forEach((order, index) => {
      const row = orders?.getRow(index + 2);
      expect(row?.getCell(2).value).toBe(order.customer);
      expect(row?.getCell(6).value).toMatchObject({ formula: expect.stringContaining(`D${index + 2}*E${index + 2}`) });
      expect(row?.getCell(6).result).toBe(exampleTotal(order));
      expect(row?.getCell(10).result ?? 0).toBe(exampleBalance(order));
    });
  });

  test("summarizes sold, paid, owed and pending deliveries over all 500 rows", async () => {
    const summary = (await load()).getWorksheet("Resumen");
    const formulas = [4, 5, 6, 7].map((row) => summary?.getCell(`B${row}`).formula);
    for (const formula of formulas) expect(formula).toContain("$501");
    expect([4, 5, 6, 7].map((row) => summary?.getCell(`A${row}`).value)).toEqual([
      "Vendido", "Pagado", "Por cobrar", "Por entregar (pedidos)",
    ]);
  });
});
