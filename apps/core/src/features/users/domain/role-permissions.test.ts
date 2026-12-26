import { expect, test } from "vitest";
import { isRole, permissionsOf, roles } from "@core/src/features/users/domain/role-permissions";

test("an administrator has every permission, a seller the selling ones and an almacenero the stock ones", () => {
  expect(permissionsOf("seller")).toEqual(["orders.view", "orders.sell", "orders.dispatch", "payments.record", "sale_documents.issue", "customers.manage", "chats.attend", "products.view"]);
  expect(permissionsOf("admin")).toEqual([...permissionsOf("seller"), "orders.cancel", "payments.void", "products.manage", "products.view_cost", "stock.adjust",
    "settings.manage", "publications.manage", "payment_reader.use", "assistants.manage", "team.manage", "discounts.manage", "discounts.unlimited", "branches.manage", "dashboard.view"]);
  expect(permissionsOf("warehouse_keeper")).toEqual(["products.view", "stock.adjust"]);
  expect(roles.every(isRole)).toBe(true);
  expect(isRole("owner")).toBe(false);
});

test("only the administrator holds dashboard.view", () => {
  expect(roles.filter((role) => permissionsOf(role).includes("dashboard.view"))).toEqual(["admin"]);
});
