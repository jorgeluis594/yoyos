import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import ExcelJS from "exceljs";
import { browserExpect, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct, deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import { seedMainPlaces } from "@core/tests/support/main-places";

const district = { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" };
const recipient = { name: "Ana Pérez Rojas", phone: "999 888 777", identity: { kind: "document", documentType: "national_id", document: "12345678" } };
const home = () => ({ method: "home", recipient, recordedBy: { kind: "seller", userId: "seller" },
  pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
  destination: { address: "Calle 2 #123", ...district, instructions: "Portón azul" } });

test("seller selects orders, exports the Olva format and downloads an xlsx with those orders", async ({ page }) => {
  const email = `courier-upload-${randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Exportación de prueba", country: "PE" });
    const seller = await systemPrisma.user.findUniqueOrThrow({ where: { email } });
    const numbers = [3001, 3002, 3003];
    const ids = await withTenantIsolation(companyId, async () => {
      const productId = randomUUID();
      const variantId = randomUUID();
      await seedProduct({ id: productId, name: "Camisa", qrCode: productId, variants: [{ id: variantId, attributes: { Talla: "M" }, sku: `SKU-${variantId}`, salePrice: 10, qrCode: variantId }] });
      const created: string[] = [];
      for (const [index, number] of numbers.entries()) {
        const id = randomUUID();
        const createdAt = new Date(Date.UTC(2026, 9, 20, 15, 0) - index * 60_000);
        await prisma.order.create({ data: { branchId: await seedMainPlaces(), id, number: BigInt(number), sellerId: seller.id, currency: "PEN", total: 10, itemsTotal: 10, delivery: home() as object, createdAt } });
        await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId, productName: "Camisa", variantAttributes: { Talla: "M" }, sku: null, quantity: 1n, unitPrice: 10, subtotal: 10 } });
        created.push(id);
      }
      return created;
    });
    const snapshot = () => withTenantIsolation(companyId!, async () => JSON.stringify(await prisma.order.findMany({ orderBy: { number: "asc" } }), (_key, value) => typeof value === "bigint" ? value.toString() : value));
    const before = await snapshot();
    expect(ids).toHaveLength(3);

    await page.goto("/es-PE/orders");
    const bar = page.getByRole("region", { name: "Pedidos seleccionados" });
    await browserExpect(bar).toHaveCount(0);
    await page.getByRole("checkbox", { name: `Seleccionar el pedido #${numbers[0]}` }).click();
    await page.getByRole("checkbox", { name: `Seleccionar el pedido #${numbers[2]}` }).click();
    await bar.getByRole("button", { name: "Exportar Excel" }).click();
    const dialog = page.getByRole("dialog", { name: /Exportar Excel/ });
    await browserExpect(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: "Olva" }).click();

    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Descargar" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^CargaMasiva_Olva_\d{4}-\d{2}-\d{2}\.xlsx$/);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load((await readFile(await file.path())) as unknown as ArrayBuffer);
    const sheet = workbook.getWorksheet("InputData")!;
    expect(sheet.rowCount).toBe(3);
    const headers = sheet.getRow(1).values as string[];
    const cell = (row: number, title: string) => sheet.getRow(row).getCell(headers.indexOf(title)).value;
    expect([cell(2, "Nro envío"), cell(3, "Nro envío")]).toEqual([1, 2]);
    for (const row of [2, 3]) {
      expect(cell(row, "Nombres")).toBe("Ana");
      expect(cell(row, "Dirección")).toBe("Calle 2 #123 (Portón azul)");
      expect(cell(row, "Distrito")).toBe("Miraflores");
    }
    await browserExpect(dialog).toBeHidden();
    expect(await snapshot()).toBe(before);
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await deleteSeededProducts();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId! } });
    });
  }
});
