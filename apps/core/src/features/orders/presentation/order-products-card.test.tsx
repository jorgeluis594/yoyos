// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { OrderProductsCard } from "@core/src/features/orders/presentation/order-products-card";
import { initialDraft, type LoadedOrder, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import type { CatalogSearch } from "@core/src/features/orders/presentation/use-catalog-search";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const orderId = "00000000-0000-4000-8000-000000001042";
const trajeM = "00000000-0000-4000-8000-0000000000a1";
const trajeL = "00000000-0000-4000-8000-0000000000a2";
const crownId = "00000000-0000-4000-8000-0000000000c2";
const revision = (letter: string) => letter.repeat(43);
const revisions = { items: revision("A"), customer: revision("B"), delivery: revision("C") };
const pen = (amount: number) => ({ amount, currency: "PEN" as const });

const item = (id: string, variantId: string, name: string, size: string | null, price: number, quantity = 1, mentionedPrice: OrderAggregateResponse["items"][number]["mentionedPrice"] = null) => ({
  id, variantId, productName: name, variantAttributes: (size ? { Talla: size } : {}) as Record<string, string>, sku: null, quantity, unitPrice: pen(price), subtotal: pen(price * quantity), mentionedPrice,
});
function order(patch: Partial<OrderAggregateResponse> = {}): OrderAggregateResponse {
  return {
    checkoutEnabledAt: null, checkoutConfirmedAt: null, number: 1042, id: orderId, companyId: "00000000-0000-4000-8000-0000000000c1", sellerId: "user-1",
    buyerContact: null, buyer: null, source: "manual", createdAt: "2026-10-30T09:10:00.000Z", scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, deliveredBy: null, shippedByVoucher: null, completedAt: null, cancelledAt: null, stockDeductedAt: null, status: "active",
    paymentStatus: "pending", paidAmount: pen(0), balanceDue: pen(178), overpaidAmount: pen(0), cancelled: false, delivery: null, deliveryStatus: "pending",
    stockDeducted: false, stockDue: null,
    items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89, 1), item("00000000-0000-4000-8000-000000000002", trajeL, "Traje de Príncipe Azul", "L", 89, 1)],
    payments: [], itemsTotal: pen(178), deliveryCost: pen(0), deliveryCharge: pen(0), extraFeeCharge: pen(0), total: pen(178), taxSubmissionLock: null, billing: null, revisions: { items: "A".repeat(43) }, ...patch,
  };
}
const loaded = (patch: Partial<LoadedOrder> = {}): LoadedOrder => ({ order: order(), revisions, lineCatalog: { [trajeM]: { stock: 5 }, [trajeL]: { stock: 2 } }, ...patch });
const saved = (patch: Partial<LoadedOrder> = {}) => initialDraft({ kind: "saved", ...loaded(patch) });
const fresh = () => initialDraft({ kind: "new", orderId, currency: "PEN" });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const catalogSearch = (over: Partial<CatalogSearch> = {}): CatalogSearch => ({ text: "", inStock: false, status: "ready", products: [], open: vi.fn(), close: vi.fn(),
  setText: vi.fn(), setInStock: vi.fn(), retry: vi.fn(), ...over });
const crown = { id: "00000000-0000-4000-8000-000000000101", name: "Corona de Príncipe", currency: "PEN" as const,
  variants: [{ id: crownId, attributes: {}, sku: null, price: 45, stock: 12, volumePrices: [] }] };
const suit = { id: "00000000-0000-4000-8000-000000000100", name: "Traje de Príncipe Azul", currency: "PEN" as const,
  variants: [{ id: trajeM, attributes: { Talla: "M" }, sku: null, price: 99, stock: 5, volumePrices: [] }] };

describe("OrderProductsCard", () => {
  let root: Root | undefined;
  let latest: OrderViewState;
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; });

  function Harness({ start, search, initiallyOpen, compact }: Readonly<{ start: OrderViewState; search: CatalogSearch; initiallyOpen: boolean; compact: boolean }>) {
    const [state, setState] = useState(start);
    const [open, setOpen] = useState(initiallyOpen);
    latest = state;
    return <I18nextProvider i18n={i18n}>
      <OrderProductsCard state={state} onChange={setState} search={search} pickerOpen={open} onPickerOpenChange={setOpen} createProductHref="/pe/products/new" compact={compact} />
    </I18nextProvider>;
  }
  async function mount(start: OrderViewState, { search = catalogSearch(), open = false, compact = false }: { search?: CatalogSearch; open?: boolean; compact?: boolean } = {}) {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<Harness start={start} search={search} initiallyOpen={open} compact={compact} />));
  }
  const text = () => (document.body.textContent ?? "").replaceAll("\u00a0", " ");
  const fields = () => [...document.querySelectorAll<HTMLInputElement>("input[data-quantity]")];
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((candidate) => candidate.getAttribute("aria-label") === name || candidate.textContent?.trim() === name)!;
  const chip = (prefix: string) => [...document.querySelectorAll<HTMLElement>("button[role=option]")].find((candidate) => candidate.getAttribute("aria-label")?.startsWith(prefix))!;
  const click = (element: HTMLElement) => act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
  async function type(input: HTMLInputElement, value: string) {
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const blur = (input: HTMLInputElement) => act(async () => { input.blur(); input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  const quantities = () => latest.draft.items.map((line) => line.quantityText);

  test("shows each line with its combination, price, subtotal, the count and the estimate note", async () => {
    await mount(saved({ order: order({ items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89, 2), item("00000000-0000-4000-8000-000000000003", crownId, "Corona de Príncipe", null, 35)], itemsTotal: pen(213), total: pen(213) }), lineCatalog: { [trajeM]: { stock: 5 }, [crownId]: { stock: 9 } } }));
    expect(text()).toContain("2 productos · 3 unidades");
    expect(text()).toContain("M · S/ 89.00 c/u");
    expect(text()).toContain("Variante única · S/ 35.00 c/u");
    expect(text()).toContain("Stock pendiente");
    expect(text()).not.toContain(i18n.t("orderView.products.estimate"));
    await type(fields()[0]!, "3");
    expect(text()).toContain(i18n.t("orderView.products.estimate"));
    expect(text()).toContain("Subtotal");
    expect(text()).toContain("S/ 302.00");
  });

  test("keeps the products of an order with a live boleta editable and says nothing of it", async () => {
    await mount(saved({ order: order({ taxSubmissionLock: { status: "issued" } }) }));
    expect(text()).not.toMatch(/boleta|factura/);
    expect(button("Agregar producto").disabled).toBe(false);
    expect(fields().every((field) => !field.disabled)).toBe(true);
    expect(button("Aumentar cantidad").disabled).toBe(false);
  });

  test("a shipped order's note still locks the products when it has a sale document", async () => {
    await mount(saved({ order: order({ taxSubmissionLock: { status: "issued" }, deliveryStatus: "shipped", stockDeducted: true, shippedAt: "2026-10-31T10:00:00.000Z" }) }));
    expect(text()).toContain("El pedido ya se envió; los productos ya no se pueden cambiar.");
    expect(button("Agregar producto").disabled).toBe(true);
  });

  test("shows the mentioned-price note on a line that has one", async () => {
    await mount(saved({ order: order({ items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89, 1, { amount: pen(80), units: 1 })] }) }));
    expect(text()).toContain("El cliente mencionó S/ 80.00 por unidad");
  });

  test("shows the empty state and opens the picker from the dashed row and from Agregar producto", async () => {
    const open = vi.fn();
    await mount(fresh(), { search: catalogSearch({ open }) });
    expect(text()).toContain("Aún no hay productos");
    expect(text()).toContain("Pulsa / o Agregar producto para buscar.");
    await click(button("Agregar producto"));
    expect(document.querySelector("input[role=combobox]")).not.toBeNull();
    expect(open).toHaveBeenCalled();
  });

  test("adds a catalog variant as a new line with quantity 1 and the catalog price", async () => {
    await mount(fresh(), { search: catalogSearch({ products: [crown] }), open: true });
    await click(button("Agregar"));
    expect(latest.draft.items).toMatchObject([{ variantId: crownId, quantityText: "1", unitPrice: pen(45), stock: 12, sellable: true }]);
  });

  test("raises the quantity instead of duplicating a variant already in the order and keeps its saved price", async () => {
    await mount(saved(), { search: catalogSearch({ products: [suit] }), open: true });
    await click(chip("M, "));
    expect(latest.draft.items.filter((line) => line.variantId === trajeM)).toMatchObject([{ quantityText: "2", unitPrice: pen(89) }]);
  });

  test("keeps the saved price when a removed saved variant is added again", async () => {
    await mount(saved(), { search: catalogSearch({ products: [suit] }), open: true });
    await click(button("Quitar Traje de Príncipe Azul, M"));
    expect(latest.draft.items.map((line) => line.variantId)).toEqual([trajeL]);
    await click(chip("M, "));
    expect(latest.draft.items.find((line) => line.variantId === trajeM)).toMatchObject({ quantityText: "1", unitPrice: pen(89) });
  });

  test("changes the quantity with the stepper and does not go below 1", async () => {
    await mount(saved());
    await click(button("Aumentar cantidad"));
    expect(quantities()).toEqual(["2", "1"]);
    await click(button("Disminuir cantidad"));
    expect(quantities()).toEqual(["1", "1"]);
    expect(button("Disminuir cantidad").disabled).toBe(true);
  });

  test("removes a line by its accessible name", async () => {
    await mount(saved());
    await click(button("Quitar Traje de Príncipe Azul, L"));
    expect(latest.draft.items.map((line) => line.variantId)).toEqual([trajeM]);
  });

  test("disables removing the only line with its note", async () => {
    await mount(saved({ order: order({ items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89)] }) }));
    const remove = button("Quitar Traje de Príncipe Azul, M");
    expect(remove.disabled).toBe(false);
    expect(remove.getAttribute("aria-disabled")).toBe("true");
    const note = document.getElementById(remove.getAttribute("aria-describedby")!)!;
    expect(note.textContent).toBe("Un pedido necesita al menos un producto. Para anularlo, cancela el pedido.");
    await click(remove);
    expect(latest.draft.items).toHaveLength(1);
  });

  test("keeps only digits while typing and marks 0 without removing the line", async () => {
    await mount(saved());
    await type(fields()[0]!, "a2b");
    expect(quantities()[0]).toBe("2");
    await type(fields()[0]!, "0");
    expect(latest.draft.items).toHaveLength(2);
    expect(text()).toContain("Escribe una cantidad de 1 o más.");
    expect(fields()[0]!.getAttribute("aria-invalid")).toBe("true");
    await type(fields()[0]!, "10000");
    expect(text()).toContain("Máximo 9999 unidades.");
  });

  test("restores the last valid quantity, never 0, when the field is cleared after an invalid one", async () => {
    await mount(saved({ order: order({ items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89)] }) }));
    await type(fields()[0]!, "0");
    expect(text()).toContain("Escribe una cantidad de 1 o más.");
    await type(fields()[0]!, "");
    await blur(fields()[0]!);
    expect(quantities()).toEqual(["1"]);
    expect(text()).not.toContain("Escribe una cantidad de 1 o más.");
  });

  test("restores the previous quantity when the field is left empty", async () => {
    await mount(saved());
    await type(fields()[0]!, "3");
    fields()[0]!.focus();
    await type(fields()[0]!, "");
    expect(quantities()[0]).toBe("");
    await blur(fields()[0]!);
    expect(quantities()[0]).toBe("3");
  });

  test("shows the stock warning on a saved line above its current stock", async () => {
    await mount(saved());
    expect(text()).not.toContain("Disponible:");
    await type(fields()[1]!, "3");
    expect(text()).toContain("Disponible: 2. Si lo cobras, el pedido quedará esperando stock.");
  });

  test("shows the no-longer-sold note when raising a line absent from the line catalog", async () => {
    await mount(saved({ lineCatalog: { [trajeM]: { stock: 5 } } }));
    expect(text()).not.toContain("Este producto ya no se vende");
    await click(document.querySelectorAll<HTMLButtonElement>("button[aria-label='Aumentar cantidad']")[1]!);
    expect(text()).toContain("Este producto ya no se vende; puedes bajar la cantidad o quitarlo.");
  });

  test("shows no stock warning or note when the line catalog is unknown", async () => {
    await mount(saved({ lineCatalog: null }));
    await type(fields()[1]!, "50");
    expect(text()).not.toContain("Disponible:");
    expect(text()).not.toContain("ya no se vende");
  });

  test("shows the combination in web format with its values joined by a middle dot", async () => {
    const twoOptions = { ...item("00000000-0000-4000-8000-000000000001", trajeM, "Traje", null, 89), variantAttributes: { Talla: "M", Color: "Azul" } };
    await mount(saved({ order: order({ items: [twoOptions, item("00000000-0000-4000-8000-000000000002", trajeL, "Traje", "L", 89)] }) }));
    expect(text()).toContain("M · Azul · S/ 89.00 c/u");
    expect(button("Quitar Traje, M · Azul")).toBeDefined();
  });

  test("returns focus to Agregar producto when the picker closes", async () => {
    await mount(fresh(), { open: true });
    await click(button("Listo"));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
    expect(document.querySelector("input[role=combobox]")).toBeNull();
    expect(document.activeElement).toBe(button("Agregar producto"));
  });

  test("warns about stock when adding a variant without stock", async () => {
    const soldOut = { ...crown, variants: [{ ...crown.variants[0]!, stock: 0 }] };
    await mount(fresh(), { search: catalogSearch({ products: [soldOut] }), open: true });
    await click(button("Agregar"));
    expect(text()).toContain("Disponible: 0. Si lo cobras");
  });

  test("adding a variant whose line has invalid text resets it to 1", async () => {
    await mount(saved(), { search: catalogSearch({ products: [suit] }), open: true });
    await type(fields()[0]!, "10000");
    await click(chip("M, "));
    expect(quantities()[0]).toBe("1");
  });

  test("keeps the products editable and shows no lock note when stock is deducted", async () => {
    await mount(saved({ order: order({ stockDeducted: true }) }));
    expect(text()).not.toContain("ya no se pueden cambiar");
    expect(button("Agregar producto").disabled).toBe(false);
    expect(button("Aumentar cantidad").disabled).toBe(false);
    expect(fields()[0]!.disabled).toBe(false);
  });

  test("shows the amber notice naming the products whose added units did not fit", async () => {
    const short = order({ stockDeducted: true });
    await mount(saved({ order: { ...short, stockDue: { kind: "partial_waiting", shortItems: [{ variantId: short.items[0]!.variantId, available: 0 }] } } }));
    expect(text()).toContain("Se guardó el cambio, pero no hay stock suficiente de Traje de Príncipe Azul (M). Se descontará cuando haya.");
    const notice = [...document.body.querySelectorAll("[role=note]")].find((el) => el.textContent?.includes("no hay stock suficiente"));
    expect(notice?.className).toContain("bg-[var(--warning-surface)]");
    expect(notice?.className).not.toContain("bg-warning/");
  });
  describe("compact rows of a saved order", () => {
    const twoLines = () => saved({ order: order({ items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89, 2), item("00000000-0000-4000-8000-000000000003", crownId, "Corona de Príncipe", null, 35)], itemsTotal: pen(213), total: pen(213) }), lineCatalog: { [trajeM]: { stock: 5 }, [crownId]: { stock: 9 } } });
    const onlyLine = () => saved({ order: order({ items: [item("00000000-0000-4000-8000-000000000001", trajeM, "Traje de Príncipe Azul", "M", 89)] }) });
    const lastLineNote = "Un pedido necesita al menos un producto. Para anularlo, cancela el pedido.";

    test("shows the count, each line's unit price and total, and no totals, stock state or search box", async () => {
      await mount(twoLines(), { compact: true });
      expect(text()).toContain("2 productos · 3 unidades");
      expect(text()).toContain("M · S/ 89.00 c/u");
      expect(text()).toContain("S/ 35.00 c/u");
      expect(text()).not.toContain("Variante única");
      expect(text()).toContain("S/ 178.00");
      expect(text()).not.toContain("Stock pendiente");
      expect(text()).not.toContain("Subtotal");
      expect(text()).not.toContain("Total");
      expect(text()).not.toContain("Buscar producto por nombre");
    });

    test("offers Agregar producto only as the list's last row, with the «/» hint, and returns focus to it", async () => {
      const open = vi.fn();
      await mount(twoLines(), { compact: true, search: catalogSearch({ open }) });
      const adds = [...document.querySelectorAll("button")].filter((candidate) => candidate.textContent?.includes("Agregar producto"));
      expect(adds).toHaveLength(1);
      expect(adds[0]!.closest("li")).toBe(document.querySelector("ul > li:last-child"));
      expect(adds[0]!.querySelector("kbd")?.textContent).toBe("/");
      await click(adds[0]!);
      expect(open).toHaveBeenCalled();
      await click(button("Listo"));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
      expect(document.activeElement).toBe(adds[0]);
    });

    test("shows the only-line note only when the seller tries to remove the last line or lower it below 1", async () => {
      await mount(onlyLine(), { compact: true });
      expect(text()).not.toContain(lastLineNote);
      const remove = button("Quitar Traje de Príncipe Azul, M");
      expect(remove.getAttribute("aria-disabled")).toBe("true");
      await click(remove);
      expect(latest.draft.items).toHaveLength(1);
      expect(text()).toContain(lastLineNote);
      expect(document.getElementById(remove.getAttribute("aria-describedby")!)?.textContent).toBe(lastLineNote);
    });

    test("lowering the only line below 1 shows the note and keeps the quantity", async () => {
      await mount(onlyLine(), { compact: true });
      const decrease = button("Disminuir cantidad");
      expect(decrease.getAttribute("aria-disabled")).toBe("true");
      await click(decrease);
      expect(quantities()).toEqual(["1"]);
      expect(text()).toContain(lastLineNote);
    });

    test("a shipped order shows plain quantities, one lock note and nothing to change", async () => {
      await mount(saved({ order: order({ deliveryStatus: "shipped", stockDeducted: true, shippedAt: "2026-10-31T10:00:00.000Z" }) }), { compact: true });
      expect(text()).toContain("× 1");
      expect(text().split("El pedido ya se envió; los productos ya no se pueden cambiar.")).toHaveLength(2);
      expect(fields()).toHaveLength(0);
      expect(document.querySelectorAll("button")).toHaveLength(0);
    });

    test("a cancelled order shows plain quantities without controls", async () => {
      await mount(saved({ order: order({ cancelled: true, status: "cancelled", cancelledAt: "2026-10-31T10:00:00.000Z" }) }), { compact: true });
      expect(text()).toContain("× 1");
      expect(document.querySelectorAll("button")).toHaveLength(0);
    });
  });
});
