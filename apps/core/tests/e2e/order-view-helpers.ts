import type { Page } from "@playwright/test";

/** Adds one unit of a product to the order through the floating picker, the way a seller does: open it, search, press the chip or «Agregar», press «Listo». */
export async function addToOrder(page: Page, productName: string, variant?: string) {
  await page.getByRole("button", { name: "Agregar producto" }).click();
  const picker = page.getByRole("dialog");
  await picker.getByRole("combobox", { name: "Buscar producto" }).fill(productName);
  const group = picker.getByRole("group", { name: productName });
  await (variant ? group.getByRole("option", { name: new RegExp(`^${variant},`) }) : group.getByRole("option", { name: "Agregar", exact: true })).click();
  await picker.getByRole("button", { name: /^Listo/ }).click();
  await picker.waitFor({ state: "hidden" });
}

/** The «Total» amount of the totals under the products, not the one the sticky bar repeats. */
export const orderTotal = (page: Page) => page.locator("dl dt", { hasText: /^Total$/ }).locator("xpath=following-sibling::dd");

/** Presses **Copiar enlace** in the line under the order's title and returns what reached the clipboard. */
export async function copyOrderLink(page: Page): Promise<string> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copiar enlace" }).click();
  await page.getByText("Enlace copiado.").waitFor({ state: "attached" });
  return await page.evaluate(() => navigator.clipboard.readText());
}

/** The labels on the saved order's title line, named «Estado del pedido: …». */
export const orderLabels = (page: Page) => page.getByRole("list", { name: /^Estado del pedido:/ });

/** Opens **Más acciones** (⋯) of the saved order's header. */
export async function openMoreActions(page: Page) {
  await page.getByRole("button", { name: "Más acciones", exact: true }).click();
}

/** **Más acciones** › **Cancelar pedido**: opens the cancel confirmation. */
export async function openCancelOrder(page: Page) {
  await openMoreActions(page);
  await page.getByRole("menuitem", { name: "Cancelar pedido" }).click();
}

/** **Editar** of «Entrega»: opens today's delivery fields in the card, unless they are already open. */
export async function editDelivery(page: Page) {
  const edit = page.locator("#order-delivery").getByRole("button", { name: "Editar", exact: true });
  if (await edit.isVisible()) await edit.click();
  await page.locator("#order-delivery").getByRole("button", { name: "Listo", exact: true }).waitFor();
}

/** «Ventas» in the breadcrumb above a saved order: the way back to the sales list. */
export async function goToSales(page: Page) {
  await page.getByRole("navigation", { name: "Ruta de navegación" }).getByRole("link", { name: "Ventas", exact: true }).click();
}
