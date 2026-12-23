import { renderToString } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createStaticHandler, createStaticRouter, StaticRouterProvider } from "react-router";
import { expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import InvoicingSettings, { ErrorBoundary, loader } from "@core/app/routes/invoicing-settings";
import { invoicing } from "@core/src/features/invoicing/composition";
import { err } from "@shared/functional";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const contextOf = (country: string) => ({ get: () => ({ company: { id: "company-1", country }, user: { id: "seller-1" }, permissions: permissionsOf("admin") }) });

/** A document request for the page, rendered on the server like the app does. */
async function renderPage(answer: "unavailable" | "unreachable") {
  vi.spyOn(invoicing, "getFiscalProfile").mockResolvedValue(err(answer === "unavailable"
    ? { code: "INVOICING_UNAVAILABLE" as const, message: "no" } : { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) as never);
  const routes = [{ path: "/", children: [{ path: "settings/invoicing", loader, Component: InvoicingSettings, ErrorBoundary }] }];
  const handler = createStaticHandler(routes);
  const context = await handler.query(new Request("http://localhost/settings/invoicing"), { requestContext: contextOf(answer === "unavailable" ? "CO" : "PE") as never });
  if (context instanceof Response) throw new Error("Expected a rendered context");
  const router = createStaticRouter(handler.dataRoutes, context);
  return { status: context.statusCode, html: renderToString(<I18nextProvider i18n={i18n}><StaticRouterProvider router={router} context={context} hydrate={false} /></I18nextProvider>) };
}

test("a company outside Peru gets the not-found page when the server renders settings/invoicing", async () => {
  const page = await renderPage("unavailable");
  expect(page.status).toBe(404);
  expect(page.html).toContain("Página no encontrada");
});

test("a failed profile read shows the load error with Reintentar", async () => {
  const page = await renderPage("unreachable");
  expect(page.status).toBe(503);
  expect(page.html).toContain("No pudimos cargar tus datos de facturación.");
  expect(page.html).toContain("Reintentar");
});
