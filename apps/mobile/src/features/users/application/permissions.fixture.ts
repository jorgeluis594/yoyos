/** What core answers for each role, for tests. Core owns the map; the app only reads the answer. */
export const sellerPermissions = ["orders.view", "orders.sell", "orders.dispatch", "payments.record", "sale_documents.issue",
  "customers.manage", "chats.attend", "products.view"];
export const adminPermissions = [...sellerPermissions, "orders.cancel", "payments.void", "products.manage", "products.view_cost",
  "stock.adjust", "settings.manage", "publications.manage", "payment_reader.use", "assistants.manage", "team.manage", "discounts.manage", "discounts.unlimited", "dashboard.view"];
export const warehouseKeeperPermissions = ["products.view", "stock.adjust"];
