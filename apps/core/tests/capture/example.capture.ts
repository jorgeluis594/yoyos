import { randomUUID } from "node:crypto";
import { browserExpect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { desktop, phone, shot } from "@core/tests/capture/capture";

// The model of a capture file, and the check that the capture run works: one company and one screen, at both widths.
test("captures the empty product list", async ({ page }) => {
  await prepareVerifiedCompany(page, { email: `capture-${randomUUID()}@example.test`, name: "Vendedora Prueba", companyName: "Tienda Prueba", country: "PE" });

  await page.setViewportSize(desktop);
  await page.goto("/products");
  await browserExpect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(page, "web-products-empty");
  await page.setViewportSize(phone);
  await shot(page, "web-products-empty-phone-width");
});
