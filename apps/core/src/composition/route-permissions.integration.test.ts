import { afterAll, expect, test } from "vitest";
import { app } from "@core/src/app";
import { requireApiCompany } from "@core/src/shared/infrastructure/api-auth-middleware";
import { permissionsOf, type Permission } from "@core/src/features/users";

type Declared = Permission | "any_active_person";

/** Every private API route and the permission it asks for. A new private route is added here, or the first test fails. */
const table: Readonly<Record<Declared, readonly string[]>> = {
  "orders.view": [
    "GET /api/orders", "GET /api/orders/mixed", "GET /api/orders/catalog", "GET /api/orders/variant-prices", "GET /api/orders/discount-limit", "GET /api/orders/:id", "GET /api/orders/:id/aggregate",
    "GET /api/orders/:id/customer", "GET /api/orders/:id/payment-methods", "GET /api/orders/:orderId/review", "GET /api/orders/:orderId/item-photos", "GET /api/company/payment-methods",
    "GET /api/company/dispatch-sender", "GET /api/delivery-settings", "GET /api/delivery-settings/courier-catalog", "GET /api/delivery-settings/agency-catalog",
    "GET /api/delivery-settings/zones", "GET /api/delivery-settings/options", "GET /api/orders/:id/ticket",
  ],
  "orders.sell": [
    "POST /api/orders", "POST /api/orders/pending", "POST /api/orders/immediate-sale", "PUT /api/orders/:id/delivery", "POST /api/orders/:orderId/checkout-link",
    "PATCH /api/orders/:orderId/items", "POST /api/orders/:orderId/items", "POST /api/orders/:orderId/reviews", "POST /api/orders/:orderId/link-actions", "GET /api/orders/:orderId/link-message", "POST /api/orders/:orderId/messages/:messageId/undo",
    "POST /api/messages/:messageId/pendings/:pendingId/add", "POST /api/messages/:messageId/pendings/:pendingId/decline", "POST /api/messages/resolutions/:resolutionId/undo",
    "GET /api/in-store-sales/options", "GET /api/in-store-sales/catalog", "GET /api/in-store-sales/codes", "GET /api/in-store-sales/stock", "POST /api/in-store-sales", "GET /api/in-store-sales/:orderId",
    "GET /api/cash-register/register", "POST /api/cash-register/shifts", "GET /api/cash-register/shifts/:shiftId", "POST /api/cash-register/shifts/:shiftId/expenses", "POST /api/cash-register/shifts/:shiftId/close",
  ],
  "orders.dispatch": [
    "POST /api/orders/:id/ship", "POST /api/orders/:id/deliver", "PATCH /api/orders/:id/shipping", "POST /api/dispatch-labels", "POST /api/courier-upload-files",
    "GET /api/label-printer", "PUT /api/label-printer", "PATCH /api/label-printer/address",
  ],
  "orders.cancel": ["POST /api/orders/:id/cancel"],
  "payments.record": [
    "POST /api/orders/:id/payments", "POST /api/orders/:id/payments/:paymentId/reject", "GET /api/orders/:id/payments/:paymentId/wallet-candidates",
    "POST /api/orders/:id/payments/:paymentId/wallet-match",
  ],
  "payments.void": ["POST /api/orders/:id/payments/:paymentId/void", "GET /api/cash-register/shifts", "POST /api/cash-register/expenses/:expenseId/void"],
  "sale_documents.issue": ["POST /api/in-store-sales/:orderId/voucher", "GET /api/orders/:id/tax-document", "POST /api/orders/:id/tax-document/handed-over"],
  "customers.manage": ["POST /api/customers/search", "POST /api/customers/conflicts"],
  "chats.attend": [
    "POST /api/messages", "POST /api/messages/questions", "POST /api/messages/orders", "POST /api/messages/pendings", "POST /api/messages/replies", "POST /api/messages/:messageId/pendings/:pendingId/ask", "POST /api/contacts/names", "PUT /api/push-devices/current",
    "GET /api/seller-notices/:messageId", "GET /api/seller-notices/:messageId/customer-message", "GET /api/team-notices/:noticeId/target", "PUT /api/whatsapp-link/qr",
    "GET /api/messaging-connection", "PUT /api/messaging-connection/linked-number",
  ],
  "products.view": [
    "GET /api/products", "GET /api/products/search-readiness", "GET /api/products/categories", "GET /api/products/:productId", "GET /api/products/:productId/stock",
    "GET /api/stock/movements", "GET /api/stock/variants",
  ],
  "products.manage": [
    "POST /api/products", "PUT /api/products/:productId", "PATCH /api/products/:productId/variants/:variantId",
    "PUT /api/products/:productId/variants/:variantId/status", "DELETE /api/products/:productId/variants/:variantId",
  ],
  "products.view_cost": [],
  "stock.adjust": ["POST /api/stock/adjustments"],
  "settings.manage": [
    "POST /api/company/payment-methods", "PUT /api/company/payment-methods/order", "POST /api/company/payment-methods/qr-checks",
    "PUT /api/company/payment-methods/:id/visibility", "PUT /api/company/payment-methods/:id", "DELETE /api/company/payment-methods/:id",
    "PUT /api/company/dispatch-sender", "PUT /api/delivery-settings", "PUT /api/delivery-settings/zones", "POST /api/delivery-settings/zones", "PUT /api/delivery-settings/zones/:zoneId",
    "POST /api/delivery-settings/zones/:zoneId/options", "PUT /api/delivery-settings/options/:optionId",
    "GET /api/catalog/settings", "PUT /api/catalog/settings", "GET /api/catalog/subdomain-availability", "PUT /api/catalog/subdomain",
    "GET /api/store-appearance", "PUT /api/store-appearance",
    "GET /api/automatic-replies/settings", "PUT /api/automatic-replies/settings", "GET /api/automatic-replies/message-count",
    "GET /api/order-closing", "PUT /api/order-closing",
  ],
  "publications.manage": [],
  "payment_reader.use": ["POST /api/wallet-payments"],
  "assistants.manage": [],
  "discounts.manage": ["GET /api/discounts/seller-cap", "PUT /api/discounts/seller-cap"],
  "discounts.unlimited": [],
  "branches.manage": [
    "GET /api/places", "POST /api/places/branches", "PUT /api/places/branches/:id", "POST /api/places/warehouses", "PUT /api/places/warehouses/:id",
  ],
  "dashboard.view": [],
  "team.manage": [
    "GET /api/team", "POST /api/team/invitations", "POST /api/team/invitations/:id/resend", "DELETE /api/team/invitations/:id",
    "PUT /api/team/members/:id/role", "PUT /api/team/members/:id/access",
  ],
  "any_active_person": ["GET /api/workplaces", "POST /api/images", "GET /api/images/:id"],
};

type Handle = ((...args: never[]) => unknown) & { permission?: Declared; stack?: readonly Layer[] };
type Layer = Readonly<{
  handle: Handle;
  match(path: string): boolean;
  path?: string;
  route?: Readonly<{ path: string; stack: readonly Readonly<{ method: string; handle: Handle }>[] }>;
}>;

/** The routes a router serves, with the permission each one declares: its own guard, or one the router applies before it. */
function routesOf(stack: readonly Layer[], prefix: string, inherited?: Declared): { route: string; permission?: Declared }[] {
  let applied = inherited;
  return stack.flatMap((layer) => {
    if (layer.route) {
      const { path, stack: handlers } = layer.route;
      const permission = handlers.find((entry) => entry.handle.permission)?.handle.permission ?? applied;
      return [...new Set(handlers.map((entry) => entry.method))].map((method) => ({ route: `${method.toUpperCase()} ${prefix}${path === "/" ? "" : path}`, permission }));
    }
    if (layer.handle.stack) return routesOf(layer.handle.stack, prefix, applied);
    applied = layer.handle.permission ?? applied;
    return [];
  });
}

/** Express 5 keeps no mount path, so each router mounted after `requireApiCompany` is matched against the paths of the table. */
function privateRoutes() {
  const prefixes = [...new Set(Object.values(table).flat().map((entry) => entry.split(" ")[1]!))]
    .flatMap((path) => path.split("/").map((_part, index, parts) => parts.slice(0, index + 1).join("/"))).filter((path) => path.split("/").length > 2)
    .sort((left, right) => left.length - right.length);
  const stack = (app as unknown as { router: { stack: readonly Layer[] } }).router.stack;
  const mounted = stack.slice(stack.findIndex((layer) => layer.handle === (requireApiCompany as unknown)) + 1).filter((layer) => layer.handle.stack);
  return mounted.flatMap((layer) => {
    const prefix = prefixes.find((candidate) => layer.match(candidate.replace(/:\w+/g, "x")));
    if (!prefix) throw new Error("A private router is mounted on a path the permission table does not know");
    return routesOf(layer.handle.stack!, prefix);
  });
}

const server = app.listen(0, "127.0.0.1");
afterAll(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });

test("every private API route declares its permission", () => {
  const found = privateRoutes();
  expect(found.filter((entry) => !entry.permission).map((entry) => entry.route)).toEqual([]);
  const expected = Object.entries(table).flatMap(([permission, routes]) => routes.map((route) => `${route} -> ${permission}`));
  expect([...new Set(found.map((entry) => `${entry.route} -> ${entry.permission}`))].sort()).toEqual(expected.sort());
});

test("the seller is left without exactly the administrator permissions", () => {
  expect((Object.keys(table) as Declared[]).filter((permission) => permission !== "any_active_person" && !permissionsOf("seller").includes(permission)).sort())
    .toEqual(["assistants.manage", "branches.manage", "dashboard.view", "discounts.manage", "discounts.unlimited", "orders.cancel", "payment_reader.use", "payments.void", "products.manage", "products.view_cost", "publications.manage", "settings.manage", "stock.adjust", "team.manage"]);
});
