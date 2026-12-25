/** The only place that maps a role to what it may do. Guards, web and mobile ask for a permission; none compares a role. */
export const roles = ["admin", "seller", "warehouse_keeper"] as const;
export type Role = (typeof roles)[number];

const sellerPermissions = ["orders.view", "orders.sell", "orders.dispatch", "payments.record", "sale_documents.issue",
  "customers.manage", "chats.attend", "products.view"] as const;
const adminOnlyPermissions = ["orders.cancel", "payments.void", "products.manage", "products.view_cost", "stock.adjust",
  "settings.manage", "publications.manage", "payment_reader.use", "assistants.manage", "team.manage",
  "discounts.manage", "discounts.unlimited", "branches.manage", "dashboard.view"] as const;
export type Permission = (typeof sellerPermissions)[number] | (typeof adminOnlyPermissions)[number];

const permissionsByRole: Readonly<Record<Role, readonly Permission[]>> = {
  admin: [...sellerPermissions, ...adminOnlyPermissions],
  seller: sellerPermissions,
  warehouse_keeper: ["products.view", "stock.adjust"],
};

export const permissionsOf = (role: Role): readonly Permission[] => permissionsByRole[role];
export const isRole = (value: unknown): value is Role => roles.some((role) => role === value);
