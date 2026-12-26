import type { Page } from "@playwright/test";
import { browserExpect } from "@core/tests/e2e/fixtures";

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

/** Adds a payment of a new sale from **Registrar pago** ▾, as on a saved order. */
export async function addPayment(page: Page, method: string) {
  await page.locator("#order-payments").getByRole("button", { name: "Registrar pago" }).click();
  await page.getByRole("menuitem", { name: method, exact: true }).click();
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
  const card = page.locator("#order-delivery");
  await card.waitFor();
  const edit = card.getByRole("button", { name: "Editar", exact: true });
  // The server's HTML shows «Editar» before React listens: on a slow host one click can be lost, so it is retried until the editor opens.
  await browserExpect(async () => {
    if (await edit.isVisible()) await edit.click({ timeout: 1_000 });
    await edit.waitFor({ state: "hidden", timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

/** The rows of «Envío» in the open delivery card: each option with its price, and store pickup. */
export const deliveryOptions = (page: Page) => page.locator("#order-delivery-rateId label");
/** The rows of the destination agencies in the open delivery card. */
export const deliveryAgencies = (page: Page) => page.locator("#order-delivery-agencyId label");

export async function chooseDeliveryOption(page: Page, name: string | RegExp) {
  await deliveryOptions(page).filter({ hasText: name }).click();
}

export const chosenDeliveryOption = (page: Page) => page.locator("#order-delivery-rateId [role=radio][aria-checked=true]");

/** «Ventas» in the breadcrumb above a saved order: the way back to the sales list. */
export async function goToSales(page: Page) {
  await page.getByRole("navigation", { name: "Ruta de navegación" }).getByRole("link", { name: "Ventas", exact: true }).click();
}
