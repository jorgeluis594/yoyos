// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import type { Money } from "@shared/money";
import { describe, expect, test } from "vitest";
import type { CheckoutDeliveryDraft } from "@core/app/components/checkout-delivery-fields";
import { CheckoutBuyerDetails, CheckoutOrderSummary, CheckoutReviewFields, CheckoutShell, checkoutSavings, checkoutTotal } from "@core/app/components/checkout-sections";
import { storefrontThemeIds } from "@core/src/features/store-appearance/domain/private-store-themes";
import { previewCheckout } from "@core/src/features/store-appearance/presentation/preview-fixtures";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const withI18n = (element: React.ReactElement) => <I18nextProvider i18n={i18n}>{element}</I18nextProvider>;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const pending = previewCheckout("Lima Studio", "review");
const replace = { delivery: { kind: "replace" }, price: { amount: 10, currency: "PEN" }, orderTotal: { amount: 128, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null } as unknown as CheckoutDeliveryDraft;
const keep = { delivery: { kind: "keep" }, price: { amount: 0, currency: "PEN" }, orderTotal: pending.total, deliveryPayment: null } as unknown as CheckoutDeliveryDraft;

describe("checkoutTotal", () => {
  test("is the order total once confirmed", () => {
    const confirmed = previewCheckout("Lima Studio", "payment");
    expect(checkoutTotal(confirmed, null)).toEqual(confirmed.total);
  });
  test("is unknown while pending without a delivery choice", () => {
    expect(checkoutTotal(pending, null)).toBeNull();
  });
  test("the checkout total while pending is the chosen rate's order total and is never summed in the browser", () => {
    const atDestination = { ...replace, price: { amount: 12, currency: "PEN" }, orderTotal: pending.itemsTotal, deliveryPayment: "at_destination", extraFee: null } as unknown as CheckoutDeliveryDraft;
    expect(checkoutTotal(pending, atDestination)).toEqual(pending.itemsTotal);
    expect(checkoutTotal(pending, replace)).toEqual({ amount: 128, currency: "PEN" });
  });
  test("keeps the order total when the saved delivery is kept", () => {
    expect(checkoutTotal(pending, keep)).toEqual(pending.total);
  });
});

describe("checkoutSavings", () => {
  const amount = (value: number) => ({ amount: value, currency: "PEN" as const });
  const saving = { ...pending, savings: { beforeDelivery: amount(60), withDelivery: amount(70) } };
  const chosen = (savings?: Money) => ({ ...replace, ...savings ? { savings } : {} }) as CheckoutDeliveryDraft;

  test("the line follows the chosen delivery and is absent at zero", () => {
    expect(checkoutSavings(saving, null)).toEqual(amount(60));
    expect(checkoutSavings(saving, chosen(amount(70)))).toEqual(amount(70));
    expect(checkoutSavings(saving, chosen(amount(60)))).toEqual(amount(60));
    // A rate without savings, and an order without any.
    expect(checkoutSavings(saving, chosen())).toBeNull();
    expect(checkoutSavings(saving, chosen(amount(0)))).toBeNull();
    expect(checkoutSavings({ ...pending, savings: undefined }, null)).toBeNull();
    expect(checkoutSavings({ ...saving, state: { kind: "confirmed", confirmedAt: "2026-01-01T12:00:00.000Z" } }, null)).toEqual(amount(70));
    expect(checkoutSavings({ ...saving, state: { kind: "cancelled" } }, null)).toBeNull();
  });

  test("the appearance preview shows what its sample order saves under the total", () => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    act(() => root.render(withI18n(<CheckoutOrderSummary checkout={pending} deliveryDraft={null} />)));
    expect(container.querySelector('[data-store-part="savings"]')?.textContent).toMatch(/^Ahorras.*13\.00$/);
    expect(container.querySelector('[data-store-part="total"] + [data-store-part="savings"]')).not.toBeNull();
    act(() => root.unmount());
  });
});

describe("CheckoutShell", () => {
  test("puts the brand inside the header with the order title", () => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    act(() => root.render(withI18n(<CheckoutShell appearance={null} checkout={pending}><p>Contenido</p></CheckoutShell>)));
    const header = container.querySelector("header")!;
    expect(header.textContent).toContain("Lima Studio");
    expect(header.querySelector("h1")?.textContent).toBe("Pedido #1001");
    act(() => root.unmount());
  });

  test("shows no status block of its own: a confirmed checkout has none, and the header notice goes under the title", () => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const confirmed = previewCheckout("Lima Studio", "payment");
    act(() => root.render(withI18n(<CheckoutShell appearance={null} checkout={confirmed}><p>Contenido</p></CheckoutShell>)));
    expect(container.querySelector("header")?.textContent).not.toContain("Pedido confirmado");
    expect(container.querySelector("[data-store-part=status]")).toBeNull();
    act(() => root.render(withI18n(<CheckoutShell appearance={null} checkout={confirmed} headerNotice={<p>Aviso</p>}><p>Contenido</p></CheckoutShell>)));
    const header = container.querySelector("header")!;
    expect(header.querySelector("h1")!.compareDocumentPosition([...header.querySelectorAll("p")].find((p) => p.textContent === "Aviso")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(header.textContent).toContain("Aviso");
    act(() => root.unmount());
  });

  test("places the brand with the theme's header justification inside the page width, not on the full-width bar", () => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    act(() => root.render(withI18n(<CheckoutShell appearance={null} checkout={pending}><p>Contenido</p></CheckoutShell>)));
    const bar = container.querySelector('[data-store-part="header"]')!;
    const row = bar.firstElementChild!;
    expect((row as HTMLElement).getAttribute("style")).toContain("var(--store-header-justify");
    expect(row.contains(container.querySelector('[data-store-part="header-brand"]'))).toBe(true);
    act(() => root.unmount());
  });
});

describe("CheckoutOrderSummary", () => {
  const withPhotos = {
    ...pending,
    items: [
      { ...pending.items[0]!, productName: "Polo básico", imageUrl: "https://cdn.example/polo.png" },
      { ...pending.items[1]!, productName: "Taza blanca", variantAttributes: {}, imageUrl: null },
    ],
  };

  function render(element: React.ReactElement) {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    act(() => root.render(withI18n(element)));
    return { container, unmount: () => { act(() => root.unmount()); container.remove(); } };
  }

  test("shows a thumbnail at the left of each product row before name, variant, quantity and subtotal", () => {
    const { container, unmount } = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={null} />);
    const rows = [...container.querySelectorAll<HTMLElement>("[data-store-part=product-row]")];
    expect(rows).toHaveLength(2);
    const [polo, taza] = rows as [HTMLElement, HTMLElement];
    expect(polo.firstElementChild?.getAttribute("data-slot")).toBe("product-thumbnail");
    expect(polo.querySelector("img")?.getAttribute("src")).toBe("https://cdn.example/polo.png");
    expect(taza.firstElementChild?.getAttribute("data-slot")).toBe("product-thumbnail");
    expect(taza.querySelector("img")).toBeNull();
    expect(taza.querySelector("[data-slot=product-thumbnail]")?.textContent).toBe("T");
    expect(polo.querySelector("[data-store-part=product-name]")?.textContent).toBe("Polo básico");
    expect(polo.querySelector("[data-store-part=product-meta]")?.textContent).toContain("M");
    expect(polo.querySelector("[data-store-part=price]")?.textContent).toContain("98");
    expect(polo.textContent).toContain("2 ×");
    unmount();
  });

  test("keeps today's «M · Azul» format for the copied combination", () => {
    const { container, unmount } = render(<CheckoutOrderSummary checkout={{ ...pending, items: [{ ...pending.items[0]!, variantAttributes: { Talla: "M", Color: "Azul" } }] }} deliveryDraft={null} />);
    expect(container.querySelector("[data-store-part=product-meta]")?.textContent).toBe("M · Azul");
    unmount();
  });

  test("the delivery row shows the fee with the paid-at-destination icon instead of free", () => {
    const draft = { delivery: { kind: "replace" }, price: { amount: 0, currency: "PEN" }, orderTotal: pending.itemsTotal, deliveryPayment: "at_destination", extraFee: null } as unknown as CheckoutDeliveryDraft;
    const { container, unmount } = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={{ ...draft, price: { amount: 12, currency: "PEN" } }} />);
    const row = container.querySelector("dl")!.children[2]!;
    expect(row.textContent).toContain("12.00");
    expect(row.textContent).toContain("Pago en destino");
    expect(row.textContent).not.toContain("Gratis");
    expect(row.querySelector("svg[aria-hidden=true]")).not.toBeNull();
    expect(container.querySelector("[data-store-part=total-amount]")?.textContent).toContain(String(pending.itemsTotal.amount));
    unmount();
  });

  test("shows Entrega and the fee each with its paid at destination mark and the total equal to the subtotal", () => {
    const draft = { delivery: { kind: "replace" }, price: { amount: 12, currency: "PEN" }, orderTotal: pending.itemsTotal, deliveryPayment: "at_destination",
      extraFee: { name: "Embalaje", amount: { amount: 5, currency: "PEN" }, payment: "at_destination" } } as unknown as CheckoutDeliveryDraft;
    const { container, unmount } = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={draft} />);
    const rows = [...container.querySelector("dl")!.children];
    expect(rows[3]?.textContent).toContain("Embalaje");
    expect(rows[3]?.textContent).toContain("5.00");
    expect(rows[3]?.textContent).toContain("Pago en destino");
    expect(rows[2]?.textContent).toContain("Pago en destino");
    expect(container.querySelector("[data-store-part=total-amount]")?.textContent).toContain(String(pending.itemsTotal.amount));
    unmount();
  });

  test("checkout summary shows Se paga en destino and the core total", () => {
    const draft = { delivery: { kind: "replace" }, price: null, orderTotal: pending.itemsTotal, deliveryPayment: "at_destination", extraFee: null } as unknown as CheckoutDeliveryDraft;
    const { container, unmount } = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={draft} />);
    const row = container.querySelector("dl")!.children[2]!;
    expect(row.textContent).toContain("Se paga en destino");
    expect(row.textContent).not.toContain("Pago en destino");
    expect(row.textContent).not.toContain("Gratis");
    expect(container.querySelector("[data-store-part=total-amount]")?.textContent).toContain(String(pending.itemsTotal.amount));
    unmount();
  });

  test("shows a prepaid fee row without a mark and no row when the delivery has no fee", () => {
    const base = { delivery: { kind: "replace" }, price: { amount: 12, currency: "PEN" }, orderTotal: { amount: pending.itemsTotal.amount + 17, currency: "PEN" }, deliveryPayment: "prepaid" };
    const fee = { ...base, extraFee: { name: "Gestión", amount: { amount: 5, currency: "PEN" }, payment: "prepaid" } } as unknown as CheckoutDeliveryDraft;
    const first = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={fee} />);
    const row = first.container.querySelector("dl")!.children[3]!;
    expect(row.textContent).toContain("Gestión");
    expect(row.textContent).not.toContain("Pago en destino");
    first.unmount();
    const second = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={{ ...fee, extraFee: null } as unknown as CheckoutDeliveryDraft} />);
    expect(second.container.querySelector("dl")!.children).toHaveLength(4);
    second.unmount();
  });

  test("labels the total «Total del pedido» once the checkout is confirmed or cancelled", () => {
    for (const state of [{ kind: "confirmed", confirmedAt: "2026-10-30T12:00:00.000Z" }, { kind: "cancelled" }] as const) {
      const { container, unmount } = render(<CheckoutOrderSummary checkout={{ ...withPhotos, state }} deliveryDraft={null} />);
      expect(container.querySelector("[data-store-part=total-label]")?.textContent).toBe("Total del pedido");
      expect(container.querySelector("section[aria-label='Total del pedido']")).not.toBeNull();
      unmount();
    }
  });

  test("a delivery covered by free delivery shows its cost struck through and «Gratis»; one paid at destination never does", () => {
    const covered = { ...replace, deliveryCharge: { amount: 0, currency: "PEN" } } as CheckoutDeliveryDraft;
    const free = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={covered} />);
    const value = free.container.querySelector("[data-store-part=free]")!;
    expect(value.querySelector("s")?.textContent?.replaceAll("\u00a0", " ")).toBe("S/ 10.00");
    expect(value.querySelector(".sr-only")?.textContent?.replaceAll("\u00a0", " ")).toBe("Antes S/ 10.00, ahora Gratis");
    free.unmount();
    const atDestination = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={{ ...covered, deliveryPayment: "at_destination" }} />);
    expect(atDestination.container.textContent).not.toContain("Gratis");
    atDestination.unmount();
  });

  test("a confirmed order with free delivery shows its cost struck through", () => {
    const { container, unmount } = render(<CheckoutOrderSummary deliveryDraft={null} checkout={{ ...withPhotos, state: { kind: "confirmed", confirmedAt: "2026-10-30T12:00:00.000Z" },
      deliveryCost: { amount: 12, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" } }} />);
    expect(container.querySelector("[data-store-part=free] s")?.textContent?.replaceAll("\u00a0", " ")).toBe("S/ 12.00");
    unmount();
  });

  test("marks the totals with their theme hooks", () => {
    const { container, unmount } = render(<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={null} />);
    expect(container.querySelector("[data-store-part=total] [data-store-part=total-label]")?.textContent).toBe("Total a pagar");
    expect(container.querySelector("[data-store-part=total-amount]")).not.toBeNull();
    expect(container.querySelectorAll("[data-store-part=card]")).toHaveLength(2);
    expect(container.querySelector("[data-store-part=section-title]")?.textContent).toBe("Productos");
    unmount();
  });

  const sameText = [
      "Lima Studio", "Pedido #1001", "Revisa los productos y el total de tu pedido.", "Tus datos", "Nombre", "Celular",
      "Datos del comprador", "Nombre", "Ana Pérez", "Celular", "+51987654321", "Productos",
      "Polo básico", "M", "2 × S/ 49.00", "S/ 98.00", "Taza blanca", "1 × Antes S/ 25.00, ahora S/ 20.00", "S/ 25.00", "S/ 20.00", "S/ 20.00", "Subtotal de productos", "S/ 118.00", "Descuento", "−S/ 8.00",
      "Entrega", "Selecciona una opción", "Total a pagar", "Selecciona entrega", "Ahorras", "S/ 13.00",
    ].join("");

  test.each(storefrontThemeIds)("keeps the same sections, fields and texts in the %s theme", (theme) => {
    const { container, unmount } = render(
      <CheckoutShell appearance={{ logoUrl: null, theme }} checkout={withPhotos} summary={<CheckoutOrderSummary checkout={withPhotos} deliveryDraft={null} />}>
        <CheckoutReviewFields message={null} name={{ defaultValue: "Ana" }} phone={{ defaultValue: "+51987654321" }} delivery={null} />
        <CheckoutBuyerDetails buyer={withPhotos.buyer} delivery={withPhotos.delivery} />
      </CheckoutShell>);
    // The thumbnails are the only content a theme adds, so their initials are left out, and so is the theme's stylesheet.
    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("[data-slot=product-thumbnail], style, [data-slot=select], [hidden]").forEach((added) => added.remove());
    expect(clone.textContent?.replaceAll("\u00a0", " ")).toBe(sameText);
    const group = container.querySelector("[data-store-part=field-group]")!;
    expect(group.querySelectorAll("[data-store-part=field]")).toHaveLength(2);
    expect(group.querySelectorAll("input:not([aria-hidden=true])")).toHaveLength(2);
    expect(container.querySelector("[data-store-part=header]")?.querySelector("[data-store-part=header-brand]")).not.toBeNull();
    expect(container.querySelector("h1[data-store-part=order-title]")?.textContent).toBe("Pedido #1001");
    unmount();
  });
});

describe("CheckoutReviewFields recipient", () => {
  const setup = (recipient?: Parameters<typeof CheckoutReviewFields>[0]["recipient"]) => {
    const container = document.createElement("div");
    const root = createRoot(container);
    void act(() => root.render(withI18n(<CheckoutReviewFields message={null} name={{ defaultValue: "Ana" }} phone={{ defaultValue: "+51977909427" }} recipient={recipient} delivery={null} />)));
    return { container, unmount: () => root.unmount() };
  };
  const person = { name: { defaultValue: "Luis" }, phone: { defaultValue: "+14155552671" } };

  test("offers no recipient check when the form leaves it out, as in the Apariencia preview", () => {
    const { container, unmount } = setup();
    expect(container.querySelector("[role=checkbox]")).toBeNull();
    unmount();
  });

  test("starts unchecked with the help and without the recipient fields", () => {
    const { container, unmount } = setup({ other: false, onOtherChange: () => undefined, ...person });
    const checkbox = container.querySelector("[role=checkbox]")!;
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(container.querySelector(`label[for=${checkbox.id}]`)?.textContent).toBe("Otra persona recibe el pedido");
    expect(container.textContent).toContain("Si no lo marcas, entregamos a tu nombre y celular.");
    expect(checkbox.getAttribute("aria-describedby")).toBeTruthy();
    expect(container.querySelector("#recipient-name")).toBeNull();
    expect(container.querySelector("#recipient-phone")).toBeNull();
    unmount();
  });

  test("checked, asks for the name and phone of who receives with the same country selector", () => {
    const { container, unmount } = setup({ other: true, onOtherChange: () => undefined, ...person });
    expect(container.querySelector("[role=checkbox]")!.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("label[for=recipient-name]")?.textContent).toBe("Nombre de quien recibe");
    expect(container.querySelector("label[for=recipient-phone]")?.textContent).toBe("Celular de quien recibe");
    expect(container.querySelector<HTMLInputElement>("#recipient-name")!.required).toBe(true);
    expect(container.querySelector<HTMLInputElement>("#recipient-phone")!.required).toBe(true);
    const countryNames = [...container.querySelectorAll("[data-slot=select]")].map(trigger => container.querySelector(`[id="${trigger.getAttribute("aria-labelledby")}"]`)?.textContent);
    expect(countryNames).toEqual(["País del teléfono", "País del teléfono"]);
    unmount();
  });

  test("shows the recipient errors in place and toggles through the check", async () => {
    const changes: boolean[] = [];
    const { container, unmount } = setup({ other: true, onOtherChange: value => changes.push(value), ...person, nameError: "Falta el nombre", phoneError: "Teléfono inválido" });
    expect(container.querySelector("#recipient-name-error")?.textContent).toBe("Falta el nombre");
    expect(container.querySelector("#recipient-phone-error")?.textContent).toBe("Teléfono inválido");
    expect(container.querySelector("#recipient-phone")!.getAttribute("aria-describedby")).toContain("recipient-phone-error");
    await act(async () => container.querySelector<HTMLButtonElement>("[role=checkbox]")!.click());
    expect(changes).toEqual([false]);
    unmount();
  });

  test("the buyer phone has no country-code hint any more", () => {
    const { container, unmount } = setup();
    expect(container.textContent).not.toContain("Incluye el código de país");
    expect(container.querySelector("#buyer-phone")).not.toBeNull();
    unmount();
  });
});

describe("CheckoutBuyerDetails", () => {
  const buyer = { name: "Ana Pérez", phone: "+51987654321" };
  const recipient = { name: "Ana", phone: "+51987654321", identity: { kind: "absent" } };
  const pricing = { deliveryPayment: "prepaid", extraFee: null };
  const render = (delivery: Parameters<typeof CheckoutBuyerDetails>[0]["delivery"]) => {
    const container = document.createElement("div");
    const root = createRoot(container);
    void act(() => root.render(withI18n(<CheckoutBuyerDetails buyer={buyer} delivery={delivery} />)));
    const list = container.querySelector("dl")!;
    const rows = [...list.querySelectorAll("dt")].map(term => [term.textContent, [...term.nextElementSibling!.querySelectorAll("span.block, :scope > span")].map(line => line.textContent).filter(Boolean).join(" | ") || term.nextElementSibling!.textContent]);
    return { rows, list, unmount: () => root.unmount() };
  };
  const agencyAt = (address: string) => ({ method: "agency", recipient: { ...recipient, identity: { kind: "document", documentType: "national_id", document: "12345678" } }, pricing,
    destination: { country: "PE", districtCode: "250101", district: "CALLERIA", province: "CORONEL PORTILLO", department: "UCAYALI" },
    courier: { id: "c1", name: "Shalom" }, agency: { id: "a1", name: "CALLERIA AV SAENZ PEÑA", address,
      location: { country: "PE", districtCode: "250101", district: "CALLERIA", province: "CORONEL PORTILLO", department: "UCAYALI" } } }) as never;

  test("lists name, phone, delivery and the agency in lines: name, street, area and the catalog reference", () => {
    const { rows, list, unmount } = render(agencyAt("AV. SAENZ PEÑA 229, CALLERIA - CORONEL PORTILLO - UCAYALI, REF. A DOS CUADRAS DEL OVALO"));
    expect(rows).toEqual([["Nombre", "Ana Pérez"], ["Celular", "+51987654321"], ["Entrega", "Envío a agencia"],
      ["Agencia", "CALLERIA AV SAENZ PEÑA | AV. SAENZ PEÑA 229, CALLERIA - CORONEL PORTILLO - UCAYALI | Calleria, Coronel Portillo, Ucayali | Ref.: A DOS CUADRAS DEL OVALO"]]);
    expect(list.querySelector("dt")?.getAttribute("data-slot")).toBe("label");
    unmount();
  });

  test("shows the whole agency address and no reference line when the catalog address has no «REF.»", () => {
    const { rows, unmount } = render(agencyAt("Av. Ejército 1020"));
    expect(rows[3]).toEqual(["Agencia", "CALLERIA AV SAENZ PEÑA | Av. Ejército 1020 | Calleria, Coronel Portillo, Ucayali"]);
    unmount();
  });

  test("lists a home delivery address with its area and instructions", () => {
    const { rows, unmount } = render({ method: "home", recipient, pricing, destination: { address: "Av. Larco 345", instructions: "Portón negro", country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA", department: "LIMA" } } as never);
    expect(rows.slice(2)).toEqual([["Entrega", "Entrega a domicilio"], ["Dirección", "Av. Larco 345 | Miraflores, Lima, Lima | Portón negro"]]);
    unmount();
  });

  test("lists the pickup point with its name and address for store pickup", () => {
    const { rows, unmount } = render({ method: "store", recipient, pickupPoint: { name: "Tienda", address: "Av. Lima 123", instructions: null }, settingsVersion: 1 } as never);
    expect(rows.slice(2)).toEqual([["Entrega", "Recojo en tienda"], ["Recojo", "Tienda | Av. Lima 123"]]);
    unmount();
  });

  test("lists only name and phone while no delivery is saved", () => {
    const { rows, unmount } = render(null);
    expect(rows).toEqual([["Nombre", "Ana Pérez"], ["Celular", "+51987654321"]]);
    unmount();
  });
});
