// Writes public/descargas/plantilla-control-de-pedidos-yoyos.xlsx from src/content/orders-template.ts.
// Run from landing/: node assets-src/build-orders-template.mjs
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import {
  couriers, exampleBalance, exampleOrders, exampleTotal, orderStatuses, paymentMethods,
  receiptStates, templateColumns, templateFile,
} from "../src/content/orders-template.ts";

const rows = 500;
const lastRow = rows + 1;
const letter = Object.fromEntries(templateColumns.map((column, index) => [column.key, String.fromCharCode(65 + index)]));
const money = '"S/ "#,##0.00';
const dateFormat = "dd/mm/yyyy";
const fill = (argb) => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const header = { font: { bold: true, color: { argb: "FFFFFFFF" } }, fill: fill("FF2B1A0F") };
const exampleFill = fill("FFFFF2B3");
const day = (iso) => new Date(`${iso}T00:00:00Z`);

const workbook = new ExcelJS.Workbook();
workbook.creator = "Yoyos";
workbook.calcProperties.fullCalcOnLoad = true;

const summary = workbook.addWorksheet("Resumen");
const orders = workbook.addWorksheet("Pedidos", { views: [{ state: "frozen", xSplit: 2, ySplit: 1 }] });
const help = workbook.addWorksheet("Cómo usar");

orders.columns = templateColumns.map(({ key, header: title, width }) => ({ key, header: title, width }));
orders.getRow(1).eachCell((cell) => Object.assign(cell, header));

const range = (key) => `Pedidos!$${letter[key]}$2:$${letter[key]}$${lastRow}`;
const lists = { method: paymentMethods, courier: couriers, status: orderStatuses, receipt: receiptStates };

for (let index = 0; index < rows; index += 1) {
  const number = index + 2;
  const row = orders.getRow(number);
  const example = exampleOrders[index];
  const cell = (key) => row.getCell(letter[key]);
  const at = (key) => `${letter[key]}${number}`;
  if (example) {
    for (const { key } of templateColumns) {
      if (key === "total" || key === "balance") continue;
      cell(key).value = key === "date" ? day(example.date) : example[key];
      cell(key).fill = exampleFill;
    }
  }
  cell("total").value = {
    formula: `IF(COUNT(${at("quantity")},${at("unitPrice")})<2,"",${at("quantity")}*${at("unitPrice")})`,
    result: example ? exampleTotal(example) : "",
  };
  cell("balance").value = {
    formula: `IF(${at("total")}="","",IF(${at("status")}="Anulado",0,${at("total")}-N(${at("advance")})-N(${at("rest")})))`,
    result: example ? exampleBalance(example) : "",
  };
  cell("date").numFmt = dateFormat;
  for (const key of ["unitPrice", "total", "advance", "rest", "balance"]) cell(key).numFmt = money;
  for (const [key, values] of Object.entries(lists)) {
    cell(key).dataValidation = { type: "list", allowBlank: true, formulae: [`"${values.join(",")}"`] };
  }
}

const active = exampleOrders.filter((order) => order.status !== "Anulado");
const open = active.filter((order) => order.status !== "Entregado");
const sum = (list, value) => list.reduce((total, order) => total + value(order), 0);
const exampleDay = "2026-12-22";
const ofDay = active.filter((order) => order.date === exampleDay);
const notCancelled = `${range("status")},"<>Anulado"`;

summary.columns = [{ width: 34 }, { width: 18 }, { width: 70 }];
const line = (number, label, formula, result, format, note) => {
  summary.getCell(`A${number}`).value = label;
  summary.getCell(`B${number}`).value = { formula, result };
  summary.getCell(`B${number}`).numFmt = format;
  if (note) summary.getCell(`C${number}`).value = note;
};
summary.getCell("A1").value = "Resumen de tus ventas";
summary.getCell("A1").font = { bold: true, size: 16 };
summary.getCell("A2").value = "Las filas amarillas de la hoja Pedidos son datos de EJEMPLO. Bórralas antes de usar la plantilla.";
summary.getCell("A2").font = { bold: true };

line(4, "Vendido", `SUMIFS(${range("total")},${notCancelled})`, sum(active, exampleTotal), money, "Total de los pedidos que no están anulados.");
line(5, "Pagado", `SUMIFS(${range("advance")},${notCancelled})+SUMIFS(${range("rest")},${notCancelled})`,
  sum(active, (order) => order.advance + order.rest), money, "Adelantos más pagos del saldo.");
line(6, "Por cobrar", `SUM(${range("balance")})`, sum(active, exampleBalance), money, "Lo que todavía te deben.");
line(7, "Por entregar (pedidos)", `COUNTIFS(${range("customer")},"<>",${range("status")},"<>Entregado",${notCancelled})`,
  open.length, "0", "Pedidos que no están entregados ni anulados.");
line(8, "Por entregar (S/)", `SUMIFS(${range("total")},${range("status")},"<>Entregado",${notCancelled})`,
  sum(open, exampleTotal), money, "Cuánto valen esos pedidos.");

summary.getCell("A10").value = "Ventas de un día";
summary.getCell("A10").font = { bold: true, size: 13 };
summary.getCell("A11").value = "Escribe la fecha";
summary.getCell("B11").value = day(exampleDay);
summary.getCell("B11").numFmt = dateFormat;
summary.getCell("B11").fill = exampleFill;
line(12, "Pedidos de ese día", `COUNTIFS(${range("date")},$B$11,${notCancelled})`, ofDay.length, "0");
line(13, "Vendido ese día", `SUMIFS(${range("total")},${range("date")},$B$11,${notCancelled})`, sum(ofDay, exampleTotal), money);
for (let number = 4; number <= 8; number += 1) summary.getCell(`B${number}`).font = { bold: true };

help.columns = [{ width: 100 }];
[
  "Cómo usar la plantilla",
  "1. Borra las filas amarillas de la hoja Pedidos: son ejemplos. No borres las columnas Total ni Saldo.",
  "2. Escribe un pedido por fila: fecha, cliente, producto, cantidad y precio unitario.",
  "3. Anota el adelanto y elige el método de pago. Cuando te paguen el resto, escríbelo en Pago del saldo.",
  "4. Total y Saldo se calculan solos.",
  "5. Cambia el Estado conforme avanzas: Pendiente, Empacado, Enviado, Entregado o Anulado.",
  "6. Mira la hoja Resumen: vendido, pagado, por cobrar y por entregar.",
  "En Google Sheets: sube el archivo a Google Drive, ábrelo y elige Archivo > Guardar como Hojas de cálculo de Google.",
  `La plantilla tiene ${rows} filas listas con fórmulas.`,
].forEach((text, index) => {
  const cell = help.getCell(`A${index + 1}`);
  cell.value = text;
  cell.alignment = { wrapText: true, vertical: "top" };
  if (index === 0) cell.font = { bold: true, size: 14 };
});

for (const sheet of [summary, orders, help]) sheet.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

const output = fileURLToPath(new URL(`../public${templateFile.path}`, import.meta.url));
await workbook.xlsx.writeFile(output);
console.log(output);
