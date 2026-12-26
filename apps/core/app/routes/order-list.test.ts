import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import resources from "@core/app/locales";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { LoaderFunctionArgs } from "react-router";
import { ok } from "@shared/functional";
import OrderList, { groupLabel, loader } from "@core/app/routes/order-list";
import { listDateTime } from "@core/app/components/order-list-cells";
import { buildPendingOrder, orderStateMachine, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, OrderId, OrderItemId, PaymentId, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { orders } from "@core/src/features/orders/composition";
import { productCategories } from "@core/src/features/products/product-categories";
import { parseOrderListQuery } from "@core/src/features/orders/presentation/order-list-filters";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { withQueries } from "@core/tests/render-with-queries";
import { testBranchId } from "@core/tests/support/test-branch";

const context = { get: () => ({ company: { country: "PE", id: "company" }, user: { id: "seller" }, permissions: permissionsOf("admin"), features: [] }) } as unknown as LoaderFunctionArgs["context"];
const args = (url: string) => ({ request: new Request(url), context }) as LoaderFunctionArgs;
const access = { companyId: "company", userId: "seller" };
const category = "00000000-0000-4000-8000-0000000000c1";

beforeEach(() => {
  vi.spyOn(productCategories, "list").mockResolvedValue(ok([{ id: category, name: "Polos", productCount: 2 }] as never));
});
afterEach(() => vi.restoreAllMocks());

async function i18nFor(language = "es") {
  const i18n = createInstance();
  await i18n.init({ lng: language, resources, interpolation: { escapeValue: false } });
  return i18n;
}

const sale = (patch: Record<string, unknown> = {}) => ({ id: "sale", number: 1001, source: "manual", buyer: { contactId: null, name: "Ana", phone: "+51987654321" },
  createdAt: "2026-12-11T20:05:00.000Z", itemCount: 1, balanceDue: { amount: 10, currency: "PEN" }, status: "active", paymentStatus: "pending",
  deliveryStatus: "pending", total: { amount: 10, currency: "PEN" }, checkoutEnabledAt: "2026-12-11T20:05:00.000Z", checkoutConfirmedAt: null,
  deliveredAt: null, completedAt: null, toReview: true, deliveryMethod: "none", district: null, ...patch });

function listHtml(i18n: Awaited<ReturnType<typeof i18nFor>>, items: object[], query = "") {
  const parsed = parseOrderListQuery(new URLSearchParams(query));
  if (!parsed.success) throw new Error("invalid query");
  const router = createMemoryRouter([{ id: "orders", path: "/", element: createElement(OrderList), loader: () => null }], {
    hydrationData: { loaderData: { orders: { list: { items, page: 1, pageSize: 20, total: items.length }, filters: parsed.data, base: "/es-PE/orders",
      counts: { unpaid: 23, undelivered: 32 }, categories: [{ id: category, name: "Polos" }], branches: [], today: "2026-12-11", courierUploadFormats: [] } } },
  });
  try { return renderToStaticMarkup(withQueries(createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router })))); }
  finally { router.dispose(); }
}
const cell = (html: string, column: string) => html.match(new RegExp(`<td[^>]*data-column="${column}"[^>]*>(.*?)</td>`))?.[1].replace(/<[^>]*>/g, "").replace(/\u00a0/g, " ");

test("the loader reads the toggles and drawer filters, lists them and counts each toggle it does not have on", async () => {
  const list = vi.spyOn(orders, "listAggregates").mockResolvedValue({ success: true, data: { items: [], page: 2, pageSize: 20, total: 7 } });
  const count = vi.spyOn(orders, "countAggregates").mockResolvedValue({ success: true, data: 4 });
  const result = await loader(args(`http://localhost/es-PE/orders?search=Ana&unpaid=1&date=range&from=2026-09-28&to=2026-09-28&payment=none,partial&category=${category}&page=2`));
  const criteria = { page: 2, customer: { kind: "all" }, search: "Ana", unpaid: true, payments: ["none", "partial"], categoryId: category,
    createdFrom: new Date("2026-09-28T05:00:00Z"), createdBefore: new Date("2026-09-29T05:00:00Z") };
  expect(list).toHaveBeenCalledWith(criteria, access);
  expect(count).toHaveBeenCalledTimes(1);
  expect(count).toHaveBeenCalledWith({ ...criteria, page: 1, undelivered: true }, access);
  expect(result.counts).toEqual({ unpaid: 7, undelivered: 4 });
  expect(result.categories).toEqual([{ id: category, name: "Polos" }]);
  expect(result.filters).toMatchObject({ search: "Ana", unpaid: true, undelivered: false, page: 2 });
  expect((await loader(args("http://localhost/pt-BR/orders"))).base).toBe("/pt-BR/orders");
  for (const invalid of ["view=unpaid", "payment=settled", `search=${"x".repeat(121)}`, "date=range&from=2026-02-31"])
    await expect(loader(args(`http://localhost/es-PE/orders?${invalid}`))).rejects.toMatchObject({ status: 400 });
});

test.each([
  ["active", "pending", "pending", 10, ["Por cobrar", "Por entregar"]],
  ["active", "pending", "pending", 4, ["Falta S/ 4.00", "Por entregar"]],
  ["active", "paid", "shipped", 0, ["Pagado", "Enviado"]],
  ["active", "pending", "delivered", 10, ["Por cobrar", "Entregado"]],
  ["completed", "paid", "delivered", 0, ["Completado", ""]],
  ["cancelled", "paid", "shipped", 0, ["Cancelado", ""]],
] as const)("a %s sale with %s payment and %s delivery reads its short states", async (status, paymentStatus, deliveryStatus, balance, expected) => {
  const html = listHtml(await i18nFor(), [sale({ status, paymentStatus, deliveryStatus, balanceDue: { amount: balance, currency: "PEN" } })]);
  expect([cell(html, "payment"), cell(html, "delivery")]).toEqual(expected);
});

test("rows show the number as the only link, the Lima date, the customer name and no old marks", async () => {
  const html = listHtml(await i18nFor(), [sale({ source: "catalog", checkoutConfirmedAt: "2026-12-11T20:10:00.000Z", deliveryMethod: "home", district: "SANTIAGO DE SURCO" })]);
  expect(cell(html, "number")).toBe("#100111 dic · 3:05 p. m.");
  expect(cell(html, "customer")).toBe("Ana");
  expect(cell(html, "delivery")).toBe("Por entregarSantiago de Surco");
  expect(html).not.toMatch(/Desde el catálogo|Confirmado por el comprador|Pendiente de confirmación|Por confirmar|Por revisar|987654321|Unidades|Distrito/);
  expect(listHtml(await i18nFor(), [sale({ buyer: null })])).toContain("Sin cliente");
  expect(cell(listHtml(await i18nFor(), [sale({ buyer: { contactId: null, name: null, phone: "+51987654321" } })]), "customer")).toBe("+51 987 654 321");
});

test("the order list shows the contact number, then the username, and Sin cliente when the buyer data and the contact are empty", async () => {
  const empty = { contactId: "c", name: null, phone: null };
  const shown = async (buyerContact: unknown) => cell(listHtml(await i18nFor(), [sale({ buyer: empty, source: "whatsapp", buyerContact })]), "customer");
  expect(await shown({ phone: "+51987654321", username: "carla.rios" })).toBe("+51 987 654 321");
  expect(await shown({ phone: null, username: "carla.rios" })).toBe("@carla.rios");
  expect(listHtml(await i18nFor(), [sale({ buyer: empty, source: "whatsapp", buyerContact: null })])).toContain("Sin cliente");
});

test("dates show the year only outside the current one and Portuguese reads its own texts", async () => {
  expect(listDateTime("2025-11-15T17:00:00.000Z", "es", "2026-12-11")).toBe("15 nov 2025 · 12:00 p. m.");
  const html = listHtml(await i18nFor("pt"), [sale({ paymentStatus: "paid", balanceDue: { amount: 0, currency: "PEN" } })]);
  expect([cell(html, "payment"), cell(html, "delivery")]).toEqual(["Pago", "A entregar"]);
});

test("toggles expose their pressed state and counter, and applied drawer filters read as removable labels", async () => {
  const html = listHtml(await i18nFor(), [sale()], `unpaid=1&date=range&from=2026-12-01&to=2026-12-11&method=home,store&category=${category}`);
  expect(html).toMatch(/<button type="button" aria-pressed="true"[^>]*>.*?Por cobrar<span class="sr-only">, <\/span><span[^>]*>23<\/span><\/button>/);
  expect(html).toMatch(/<button type="button" aria-pressed="false"[^>]*>Por entregar<span class="sr-only">, <\/span><span[^>]*>32<\/span><\/button>/);
  expect(html).toContain("Filtrando por:");
  expect(html).toContain('aria-label="Quitar 1 dic – 11 dic"');
  expect(html).toContain('aria-label="Quitar Domicilio, Recojo en tienda"');
  expect(html).toContain('aria-label="Quitar Polos"');
  expect(html).toContain('aria-label="Filtros, 3 aplicados"');
  expect(html).toContain("Borrar filtros");
  expect(html).toContain('aria-label="Buscar por nombre, teléfono o n.º de pedido"');
});

test("an empty filtered list offers to see every sale", async () => {
  const html = listHtml(await i18nFor(), [], "undelivered=1&search=rosa");
  expect(html).toContain("No hay ventas con estos filtros.");
  expect(html).toMatch(/href="\/es-PE\/orders" data-discover="true">Ver todas las ventas/);
  expect(listHtml(await i18nFor(), [])).toContain("Aún no hay pedidos.");
});

test("date labels name a preset, a range or one open end", async () => {
  const i18n = await i18nFor();
  const label = (query: string) => {
    const parsed = parseOrderListQuery(new URLSearchParams(query));
    if (!parsed.success) throw new Error("invalid");
    return groupLabel(i18n.t, "date", parsed.data, [], "es", "2026-12-11");
  };
  expect(label("date=last7")).toBe("Últimos 7 días");
  expect(label("date=range&from=2026-12-01")).toBe("Desde 1 dic");
  expect(label("date=range&to=2025-12-11")).toBe("Hasta 11 dic 2025");
});

test("web list counts units across product lines and shows the remaining balance after a partial payment", async () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const built = buildPendingOrder({ branchId: testBranchId, number: 1001 as OrderNumber, id: id(1) as OrderId, companyId: id(2) as CompanyId,
    sellerId: "seller" as UserId, customer: { kind: "general_public" }, createdAt: new Date("2026-09-28T12:00:00Z"),
    items: [3, 2].map((quantity, index) => ({ id: id(index + 3) as OrderItemId, variantId: id(index + 5) as VariantId,
      productName: "Producto", variantAttributes: {}, sku: null, quantity, unitPrice: money(10) })) });
  if (!built.success) throw new Error(built.error.message);
  const paid = orderStateMachine.registerPayment(built.data, { id: id(7) as PaymentId, orderId: built.data.id,
    status: "confirmed", amount: money(20), method: "digital_wallet", deductStockIfPartial: false, data: { confirmedAt: new Date("2026-09-28T12:00:00Z"),
      confirmedBy: { kind: "seller", userId: "seller" as UserId }, evidence: { kind: "manual" } } });
  if (!paid.success) throw new Error(paid.error.message);
  vi.spyOn(orders, "listAggregates").mockResolvedValue({ success: true, data: { items: [paid.data], page: 1, pageSize: 20, total: 1 } });
  vi.spyOn(orders, "countAggregates").mockResolvedValue({ success: true, data: 1 });
  const describe = vi.spyOn(orders, "describeStockDue");
  const result = await loader(args("http://localhost/es-PE/orders"));
  expect(result.list.items[0]).toMatchObject({ itemCount: 5, balanceDue: money(30), total: money(50) });
  expect(describe).not.toHaveBeenCalled();
  expect(JSON.stringify(result.list)).not.toContain("stockDue");
});

test("web list loader returns the delivery method and district of each stored snapshot without extra reads", async () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const built = (n: number) => {
    const result = buildPendingOrder({ branchId: testBranchId, number: (1000 + n) as OrderNumber, id: id(n) as OrderId, companyId: id(2) as CompanyId,
      sellerId: "seller" as UserId, customer: { kind: "general_public" }, createdAt: new Date("2026-09-28T12:00:00Z"),
      items: [{ id: id(n + 20) as OrderItemId, variantId: id(n + 30) as VariantId, productName: "Producto", variantAttributes: {}, sku: null,
        quantity: 1, unitPrice: { amount: 10, currency: "PEN" } }] });
    if (!result.success) throw new Error(result.error.message);
    return result.data;
  };
  const district = (name: string) => ({ country: "PE", districtCode: "150122", district: name, province: "LIMA METROPOLITANA", department: "LIMA" }) as const;
  const recipient = { name: "Ana", phone: "999", identity: { kind: "absent" } } as const;
  const pricing = { quotationId: id(11), rateId: id(12), optionId: id(13), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null };
  const recordedBy = { kind: "buyer" } as const;
  const home = { method: "home", recipient, destination: { ...district("MIRAFLORES"), address: "Av. 1", instructions: null }, pricing, recordedBy };
  const agency = { method: "agency", recipient: { ...recipient, identity: { kind: "document", documentType: "passport", document: "001" } }, destination: district("SURCO"), pricing, courier: { id: id(14), name: "Olva" },
    agency: { id: id(15), name: "Sede", address: "Jr. 1", location: district("LA VICTORIA") }, recordedBy };
  const store = { method: "store", recipient, pickupPoint: { name: "Tienda", address: "Calle 1", instructions: null }, settingsVersion: 1, recordedBy };
  const items = [{ ...built(1), delivery: home }, { ...built(2), delivery: agency }, { ...built(3), delivery: store },
    built(4), { ...built(5), delivery: home, cancelled: true, cancelledAt: new Date("2026-10-01T00:00:00Z") }] as unknown as OrderAggregate[];
  const list = vi.spyOn(orders, "listAggregates").mockResolvedValue({ success: true, data: { items, page: 1, pageSize: 20, total: 5 } });
  vi.spyOn(orders, "countAggregates").mockResolvedValue({ success: true, data: 0 });

  const result = await loader(args("http://localhost/es-PE/orders"));

  expect(list).toHaveBeenCalledTimes(1);
  expect(result.list.items.map(({ deliveryMethod, district }) => ({ deliveryMethod, district }))).toEqual([
    { deliveryMethod: "home", district: "MIRAFLORES" }, { deliveryMethod: "agency", district: "LA VICTORIA" },
    { deliveryMethod: "pickup", district: null }, { deliveryMethod: "none", district: null },
    { deliveryMethod: "home", district: "MIRAFLORES" },
  ]);
});

test("the applied dispatch filter shows its label in both languages and its X removes only it", async () => {
  const query = "payment=to_review&dispatch=overdue,today";
  const spanish = listHtml(await i18nFor(), [sale()], query);
  expect(spanish).toContain('aria-label="Quitar Atrasado, Para hoy"');
  expect(spanish).toContain('aria-label="Quitar Pago por revisar"');
  expect(spanish).toMatch(/aria-label="Quitar Atrasado, Para hoy"[^>]*href="\/es-PE\/orders\?payment=to_review"/);
  const portuguese = listHtml(await i18nFor("pt"), [sale()], query);
  expect(portuguese).toContain('aria-label="Remover Atrasado, Para hoje"');
  expect(portuguese).toContain('aria-label="Remover Pagamento para revisar"');
});
