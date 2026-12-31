import type { RouteConfigEntry } from "@react-router/dev/routes";
import { describe, expect, test } from "vitest";
import { middleware as privateAccess } from "@core/app/private-access";
import { privateUserContext } from "@core/app/private-user-context";
import routes from "@core/app/routes";
import type { Permission } from "@core/src/features/users";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

type PagePermissions = Readonly<{ loader?: Permission | "any_active_person"; action?: Permission }>;
const both = (permission: Permission): PagePermissions => ({ loader: permission, action: permission });
const read = (permission: Permission | "any_active_person"): PagePermissions => ({ loader: permission });

// What each private page asks. A new page fails below until it is written here and refuses without it.
const pages: Readonly<Record<string, PagePermissions>> = {
  "routes/dashboard.tsx": read("any_active_person"),
  "routes/product-list.tsx": read("products.view"),
  "routes/product-new.tsx": both("products.manage"),
  "routes/product-categories.tsx": both("products.manage"),
  "routes/stock-movements.tsx": read("products.view"),
  "routes/stock-adjustment-new.tsx": read("stock.adjust"),
  "routes/product-edit.tsx": read("products.manage"),
  "routes/product-detail.tsx": { loader: "products.view", action: "products.manage" },
  "routes/product-variant.tsx": { loader: "products.view", action: "products.manage" },
  "routes/delivery-settings.tsx": both("settings.manage"),
  "routes/order-new.tsx": both("orders.sell"),
  "routes/order-list.tsx": read("orders.view"),
  "routes/order-list-count.ts": read("orders.view"),
  // Its action asks per operation: see below.
  "routes/order-detail.tsx": read("orders.view"),
  "routes/customer-list.tsx": read("customers.manage"),
  "routes/customer-detail.tsx": both("customers.manage"),
  "routes/payment-settings.tsx": read("settings.manage"),
  "routes/invoicing-settings.tsx": both("settings.manage"),
  "routes/store-appearance-settings.tsx": both("settings.manage"),
  "routes/store-appearance-preview.tsx": read("settings.manage"),
  "routes/store-appearance-catalog-cards.ts": read("settings.manage"),
  "routes/catalog-settings.tsx": read("settings.manage"),
  "routes/automatic-replies.tsx": both("settings.manage"),
  "routes/order-closing.tsx": both("settings.manage"),
  "routes/assistant-settings.tsx": both("assistants.manage"),
  "routes/team.tsx": read("team.manage"),
  "routes/branches.tsx": read("branches.manage"),
  "routes/social-publications.tsx": both("publications.manage"),
  "routes/messaging-connection.tsx": both("settings.manage"),
  "routes/discount-list.tsx": both("discounts.manage"),
  "routes/promotion-form.tsx": both("discounts.manage"),
  "routes/free-delivery-form.tsx": both("discounts.manage"),
  "routes/order-sale-documents.ts": both("sale_documents.issue"),
  "routes/order-sale-documents-check.ts": { action: "sale_documents.issue" },
  "routes/order-sale-documents-file.ts": read("sale_documents.issue"),
  "routes/order-sales-note.ts": { action: "sale_documents.issue" },
  "routes/in-store-sale.tsx": read("orders.sell"),
  "routes/cash-register.tsx": read("orders.sell"),
  "routes/cash-register-shifts.tsx": read("payments.void"),
  "routes/cash-register-shift.tsx": read("payments.void"),
};
/** What a page reads or writes by itself: a refusal is a JSON 403, so what is on screen stays. */
const resources: Readonly<Record<string, PagePermissions>> = {
  "routes/cash-register-data.ts": both("orders.sell"),
  "routes/in-store-sale-charge.ts": { action: "orders.sell" },
  "routes/in-store-sale-status.ts": read("orders.sell"),
  "routes/in-store-sale-variants.ts": read("orders.sell"),
  "routes/order-ticket.ts": read("orders.view"),
};
/** Private pages that resolve the session themselves and answer a refusal their own way, covered by their own tests. */
const selfGuarded = ["routes/social-account-callback.ts", "routes/assistant-authorize.tsx"];

type PageModule = Readonly<{ loader?: (args: never) => unknown; action?: (args: never) => unknown; middleware?: unknown }>;
const load = (file: string): Promise<PageModule> => import(/* @vite-ignore */ `../../app/${file}`);

/** Every route module, and whether it hangs from the private layout. */
function modules(entries: readonly RouteConfigEntry[], insideLayout = false): { file: string; insideLayout: boolean }[] {
  return entries.flatMap((entry) => {
    const layout = entry.file === "routes/private-layout.tsx" || entry.file === "routes/private-section.tsx";
    return [...(layout ? [] : [{ file: entry.file, insideLayout }]), ...modules(entry.children ?? [], insideLayout || layout)];
  });
}

async function privatePages(): Promise<string[]> {
  const found = new Set<string>();
  for (const { file, insideLayout } of modules(routes as RouteConfigEntry[])) {
    if (insideLayout || selfGuarded.includes(file) || (await load(file)).middleware === privateAccess) found.add(file);
  }
  return [...found].sort();
}

const context = (permissions: readonly Permission[]) => ({
  get: (key: unknown) => key === privateUserContext
    ? { permissions, features: [], company: { id: crypto.randomUUID(), name: "Tienda", country: "PE" }, user: { id: "seller", name: "Ana" } }
    : undefined,
});
const allBut = (permission: Permission) => permissionsOf("admin").filter((held) => held !== permission);
const args = (permission: Permission, request = new Request("http://localhost/es-PE/page", { method: "POST" })) =>
  ({ context: context(allBut(permission)), params: {}, request }) as never;
const thrownBy = async (run: () => unknown): Promise<unknown> => {
  try { await run(); } catch (thrown) { return thrown; }
  throw new Error("The page let the request through");
};
async function expectRefusedAction(run: () => unknown) {
  const thrown = await thrownBy(run);
  expect(thrown).toBeInstanceOf(Response);
  expect((thrown as Response).headers.get("Location")).toBe("/es-PE/page?denied=role");
}

describe("private pages", () => {
  test("every private page declares its permission and has a loader when restricted", async () => {
    expect(await privatePages()).toEqual([...Object.keys(pages), ...Object.keys(resources), ...selfGuarded].sort());
    for (const [file, permissions] of Object.entries(pages)) {
      const page = await load(file);
      expect(Boolean(page.loader), `${file} loader`).toBe(Boolean(permissions.loader));
      // The order's action is the one asked per operation.
      if (file !== "routes/order-detail.tsx") expect(Boolean(page.action), `${file} action`).toBe(Boolean(permissions.action));
      const { loader, action } = permissions;
      if (loader && loader !== "any_active_person") {
        const thrown = await thrownBy(() => page.loader!(args(loader)));
        expect(thrown, file).toMatchObject({ data: { reason: "section_forbidden" }, init: { status: 403 } });
      }
      if (action) await expectRefusedAction(() => page.action!(args(action)));
    }
  });

  test("every resource of a page refuses without its permission", async () => {
    for (const [file, { loader, action }] of Object.entries(resources)) {
      const resource = await load(file);
      const asked: [unknown, ((args: never) => unknown) | undefined, Permission | undefined][] =
        [["loader", resource.loader, loader === "any_active_person" ? undefined : loader], ["action", resource.action, action]];
      for (const [kind, run, permission] of asked) {
        expect(Boolean(run), `${file} ${kind}`).toBe(Boolean(permission));
        if (!run || !permission) continue;
        const answer = await run(args(permission)) as Response;
        expect(answer.status, `${file} ${kind}`).toBe(403);
        expect(await answer.json()).toMatchObject({ code: "PERMISSION_DENIED" });
      }
    }
  });

  test("voiding an expense asks payments.void", async () => {
    const { action } = await load("routes/cash-register-data.ts");
    const request = new Request("http://localhost/es-PE/cash-register/data", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ intent: "void_expense", expenseId: crypto.randomUUID() }) });
    const answer = await action!(args("payments.void", request)) as Response;
    expect(answer.status).toBe(403);
  });

  test.each([
    ["cancel", "orders.cancel"], ["void", "payments.void"], ["ship", "orders.dispatch"], ["deliver", "orders.dispatch"],
    ["confirm", "payments.record"], ["reject", "payments.record"],
  ] as const)("the order's %s operation asks %s", async (operation, permission) => {
    const { action } = await load("routes/order-detail.tsx");
    const request = new Request("http://localhost/es-PE/page", { method: "POST", body: new URLSearchParams({ operation }) });
    await expectRefusedAction(() => action!(args(permission, request)));
  });

  test("saving the order asks orders.sell", async () => {
    const { action } = await load("routes/order-detail.tsx");
    const request = new Request("http://localhost/es-PE/page", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    await expectRefusedAction(() => action!(args("orders.sell", request)));
  });
});
