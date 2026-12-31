import { createInstance } from "i18next";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import { companyPath, localizedPath } from "@core/app/locale";

test("authentication translations exist in both languages and preserve localized links", async () => {
  expect(Object.keys(resources.pt.translation.auth).sort()).toEqual(Object.keys(resources.es.translation.auth).sort());
  expect(Object.keys(resources.pt.translation.common).sort()).toEqual(Object.keys(resources.es.translation.common).sort());
  expect(Object.keys(resources.pt.translation.nav).sort()).toEqual(Object.keys(resources.es.translation.nav).sort());
  expect(Object.keys(resources.pt.translation.products).sort()).toEqual(Object.keys(resources.es.translation.products).sort());
  expect(Object.keys(resources.pt.translation.orders).sort()).toEqual(Object.keys(resources.es.translation.orders).sort());
  expect(Object.keys(resources.pt.translation.orderList).sort()).toEqual(Object.keys(resources.es.translation.orderList).sort());
  expect(Object.keys(resources.pt.translation.productEditor).sort()).toEqual(Object.keys(resources.es.translation.productEditor).sort());
  expect(Object.keys(resources.pt.translation.variantDetail).sort()).toEqual(Object.keys(resources.es.translation.variantDetail).sort());
  expect(Object.keys(resources.pt.translation.productErrors).sort()).toEqual(Object.keys(resources.es.translation.productErrors).sort());
  expect(Object.keys(resources.pt.translation.productErrors.label).sort()).toEqual(Object.keys(resources.es.translation.productErrors.label).sort());
  expect(Object.keys(resources.pt.translation.productErrors.subject).sort()).toEqual(Object.keys(resources.es.translation.productErrors.subject).sort());
  expect(Object.keys(resources.pt.translation.emails).sort()).toEqual(Object.keys(resources.es.translation.emails).sort());
  expect(Object.keys(resources.pt.translation.deliverySettings).sort()).toEqual(Object.keys(resources.es.translation.deliverySettings).sort());
  expect(Object.keys(resources.pt.translation.dispatchSender).sort()).toEqual(Object.keys(resources.es.translation.dispatchSender).sort());
  expect(Object.keys(resources.pt.translation.orderDelivery).sort()).toEqual(Object.keys(resources.es.translation.orderDelivery).sort());
  expect(Object.keys(resources.pt.translation.assistants).sort()).toEqual(Object.keys(resources.es.translation.assistants).sort());
  expect(Object.keys(resources.pt.translation.orderView).sort()).toEqual(Object.keys(resources.es.translation.orderView).sort());
  const i18n = createInstance();
  await i18n.init({ lng: "pt", resources });
  expect(i18n.t("orders.balanceDue", { amount: "R$ 10,00" })).toBe("Pendente: R$ 10,00");
  expect(i18n.t("auth.resetTitle")).toBe("Redefinir senha");
  expect(i18n.t("common.close")).toBe("Fechar");
  expect(i18n.t("nav.greeting", { name: "Ana" })).toBe("Olá, Ana");
  expect(i18n.t("orders.itemCount_one", { count: 1 })).toBe("1 produto");
  expect(i18n.t("orders.itemCount_other", { count: 2 })).toBe("2 produtos");
  expect(localizedPath("/pt-BR/forgot-password", "/reset-password")).toBe("/pt-BR/reset-password");
  expect(localizedPath("/es-PE/login", "/dashboard")).toBe("/es-PE/dashboard");
  expect(localizedPath("/login", "/dashboard")).toBe("/dashboard");
  expect(companyPath("/pt-BR/products", "PE", "/products/1")).toBe("/pt-BR/products/1");
  expect(companyPath("/products", "PE", "/products/1")).toBe("/es-PE/products/1");
});

function keyPaths(value: unknown, prefix = ""): string[] {
  if (typeof value !== "object" || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key));
}

test("Spanish and Portuguese panel texts contain the same keys", () => {
  expect(keyPaths(resources.pt.translation).sort()).toEqual(keyPaths(resources.es.translation).sort());
});

test("order view texts have the same nested keys in both languages and interpolate", async () => {
  expect(keyPaths(resources.pt.translation.orderView).sort()).toEqual(keyPaths(resources.es.translation.orderView).sort());
  const i18n = createInstance();
  await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
  expect(i18n.t("orderView.products.partialStock", { items: "Camisa (M)" })).toBe("Se guardó el cambio, pero no hay stock suficiente de Camisa (M). Se descontará cuando haya.");
  expect(i18n.t("orderView.picker.results", { count: 3 })).toBe("3 resultados");
  expect(i18n.t("orderView.picker.results", { count: 1 })).toBe("1 resultado");
  expect(i18n.t("orderView.picker.done", { count: 2 })).toBe("Listo · 2 agregados");
  expect(i18n.t("orderView.status.fieldsInvalid", { count: 1 })).toBe("No se guardó: revisa 1 campo marcado.");
  await i18n.changeLanguage("pt");
  expect(i18n.t("orderSaved.payment.due", { amount: "R$ 148,00" })).toBe("Falta R$ 148,00");
  expect(i18n.t("orderView.picker.results", { count: 3 })).toBe("3 resultados");
  expect(i18n.t("orderView.labels.shipped")).toBe("Enviada");
});

test("product and catalog category texts exist in both languages with plurals and interpolation", async () => {
  for (const namespace of ["productCategories", "catalogCategories"] as const) {
    expect(Object.keys(resources.es.translation[namespace]).length).toBeGreaterThan(0);
    expect(keyPaths(resources.pt.translation[namespace]).sort()).toEqual(keyPaths(resources.es.translation[namespace]).sort());
  }
  const i18n = createInstance();
  await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
  expect(i18n.t("productCategories.productCount", { count: 1 })).toBe("1 producto");
  expect(i18n.t("productCategories.productCount", { count: 8 })).toBe("8 productos");
  expect(i18n.t("productCategories.nameTaken", { name: "Polos" })).toBe("Ya tienes otra categoría llamada «Polos».");
  expect(i18n.t("productCategories.deleteBody", { count: 1 })).toBe("Se quitará de 1 producto. Los productos no se eliminan.");
  expect(i18n.t("catalogCategories.chipLabel", { name: "Polos", count: 3 })).toBe("Polos, 3 productos");
  const catalog = i18n.getFixedT("es");
  await i18n.changeLanguage("pt");
  expect(catalog("catalogCategories.allLabel", { count: 2 })).toBe("Todos, 2 productos");
  expect(i18n.t("productCategories.productCount", { count: 1 })).toBe("1 produto");
  expect(i18n.t("productCategories.companyLimit", { max: 100 })).toBe("Você chegou ao máximo de 100 categorias. Para criar outra, exclua alguma em Produtos › Gerenciar categorias.");
  expect(i18n.t("productCategories.screenButton")).toBe("Gerenciar categorias");
  expect(i18n.t("productCategories.allAssigned")).toBe("Você já adicionou todas as suas categorias. Escreva um nome para criar outra.");
});

const leafKeys = (value: unknown, prefix = ""): string[] => typeof value === "object" && value !== null
  ? Object.entries(value).flatMap(([key, inner]) => leafKeys(inner, `${prefix}${key}.`))
  : [prefix.slice(0, -1)];

test("every new connection text exists in es and pt", () => {
  const spanish = (resources.es.translation as Record<string, unknown>).socialConnection;
  const portuguese = (resources.pt.translation as Record<string, unknown>).socialConnection;
  expect(leafKeys(portuguese).sort()).toEqual(leafKeys(spanish).sort());
  expect(leafKeys(spanish).length).toBeGreaterThan(30);
});
test("storefront and private design texts exist in both languages and fill the message templates", async () => {
  for (const namespace of ["catalogStorefront", "privateDesign"] as const) {
    expect(Object.keys(resources.es.translation[namespace]).length).toBeGreaterThan(0);
    expect(keyPaths(resources.pt.translation[namespace]).sort()).toEqual(keyPaths(resources.es.translation[namespace]).sort());
  }
  const i18n = createInstance();
  await i18n.init({ lng: "es", resources, interpolation: { escapeValue: false } });
  const catalog = i18n.getFixedT("es");
  expect(catalog("catalogStorefront.unitPrice")).toBe("Precio unitario");
  expect(catalog("catalogStorefront.paymentMethods", { methods: "Yape · Transferencia BCP" })).toBe("Medios de pago: Yape · Transferencia BCP");
  expect(catalog("catalogStorefront.orderByChat")).toBe("Pedir por WhatsApp");
  expect(catalog("catalogStorefront.orderByChatLabel")).toBe("Pedir por WhatsApp (se abre en una pestaña nueva)");
  expect(catalog("catalogStorefront.floatingChatLabel")).toBe("Escribir por WhatsApp (se abre en una pestaña nueva)");
  expect(catalog("catalogStorefront.productMessage", { product: "Vestido Lila Midi", link: "https://t.yoyos.lat/productos/1" })).toBe("Hola, me interesa Vestido Lila Midi: https://t.yoyos.lat/productos/1");
  expect(catalog("catalogStorefront.productOptionsMessage", { product: "Vestido Lila Midi", options: "M", link: "https://t.yoyos.lat/productos/1" })).toBe("Hola, me interesa Vestido Lila Midi en M: https://t.yoyos.lat/productos/1");
  expect(catalog("catalogStorefront.storeMessage", { link: "https://t.yoyos.lat/" })).toBe("Hola, vi tu catálogo y tengo una consulta: https://t.yoyos.lat/");
  expect(i18n.t("storePreview.privateLabel", { origin: "Tus productos" })).toBe("Diseño a medida · Tus productos");
  await i18n.changeLanguage("pt");
  expect(i18n.t("privateDesign.title")).toBe("Design sob medida");
  expect(i18n.t("storePreview.privateLabel", { origin: "Seus produtos" })).toBe("Design sob medida · Seus produtos");
  expect(catalog("catalogStorefront.newest")).toBe("Nuevo ingreso");
});

test("no product text mentions a QR in any language", () => {
  for (const language of ["es", "pt"] as const) {
    const { productEditor, variantDetail } = resources[language].translation;
    expect(JSON.stringify({ productEditor, variantDetail })).not.toMatch(/\bQR\b/i);
  }
});
