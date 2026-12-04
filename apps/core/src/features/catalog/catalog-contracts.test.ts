import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import { parseCartQuantity, parseCatalogSearch } from "@core/src/features/catalog/domain/catalog";
import { classifyHost } from "@core/src/features/catalog/domain/store-host";
import { saveCatalogSubdomain, setCatalogPublication } from "@core/src/features/catalog/application/catalog-settings";
import { continueToCheckout } from "@core/src/features/catalog/application/continue-to-checkout";

const down = { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" };
const access = { companyId: "c1", userId: "u1" } as never;

describe("catalog input rules", () => {
  test("a search has two to eighty characters once trimmed", () => {
    expect(parseCatalogSearch(" ab ")).toEqual({ success: true, data: "ab" });
    expect(parseCatalogSearch("x".repeat(80))).toMatchObject({ success: true });
    for (const value of ["a", " a ", "x".repeat(81)]) expect(parseCatalogSearch(value)).toEqual({ success: false, error: { code: "INVALID_SEARCH", message: "Search must have 2 to 80 characters" } });
  });

  test("a cart quantity is a whole number from one to ninety nine", () => {
    expect(parseCartQuantity(1)).toMatchObject({ success: true });
    expect(parseCartQuantity(99)).toMatchObject({ success: true });
    for (const value of [0, 100, 1.5, Number.NaN]) expect(parseCartQuantity(value)).toEqual({ success: false, error: { code: "INVALID_QUANTITY", message: "Quantity must be a whole number from 1 to 99" } });
  });

  test("a host is a store only for one valid label under the base host, ignoring case, port and trailing dot", () => {
    const config = { baseHostname: "yoyos.shop", appHostname: "app.yoyos.shop" };
    expect(classifyHost("Kira.Yoyos.Shop:3000", config)).toEqual({ kind: "store", subdomain: "kira" });
    expect(classifyHost("kira.yoyos.shop.", config)).toEqual({ kind: "store", subdomain: "kira" });
    expect(classifyHost("app.yoyos.shop", config)).toEqual({ kind: "app" });
    expect(classifyHost("other.example.com", config)).toEqual({ kind: "app" });
    expect(classifyHost("a.b.yoyos.shop", config)).toEqual({ kind: "invalid" });
    expect(classifyHost("-bad-.yoyos.shop", config)).toEqual({ kind: "invalid" });
    expect(classifyHost("kira.yoyos.shop:80:90", config)).toEqual({ kind: "app" });
  });
});

describe("catalog settings", () => {
  const stored = (subdomain: string | null) => async () => ok({ published: false, subdomain, companyName: "Kira" } as never);

  test("refuses a reserved subdomain but keeps one the company already has", async () => {
    const deps = { readCatalogSettings: stored(null), saveSubdomain: async () => ok(null) } as never;
    expect(await saveCatalogSubdomain({ subdomain: "app" }, access, deps)).toEqual({ success: false, error: { code: "SUBDOMAIN_RESERVED", message: "Subdomain is reserved" } });
    expect(await saveCatalogSubdomain({ subdomain: "app" }, access, { readCatalogSettings: stored("app"), saveSubdomain: async () => ok(null) } as never)).toMatchObject({ success: true, data: { change: "unchanged" } });
  });

  test("passes on a failure to read or save the subdomain", async () => {
    expect(await saveCatalogSubdomain({ subdomain: "kira" }, access, { readCatalogSettings: async () => err(down), saveSubdomain: async () => ok(null) } as never)).toEqual({ success: false, error: down });
    expect(await saveCatalogSubdomain({ subdomain: "kira" }, access, { readCatalogSettings: stored(null), saveSubdomain: async () => err(down) } as never)).toEqual({ success: false, error: down });
    expect(await saveCatalogSubdomain({ subdomain: "kira" }, access, { readCatalogSettings: stored(null), saveSubdomain: async () => ok(null) } as never))
      .toMatchObject({ success: true, data: { change: "first", settings: { subdomain: "kira" } } });
  });

  test("publishing needs a subdomain and passes on storage failures", async () => {
    expect(await setCatalogPublication({ published: true }, access, { savePublication: async () => ok("subdomain_missing"), readCatalogSettings: stored(null) } as never))
      .toEqual({ success: false, error: { code: "SUBDOMAIN_REQUIRED", message: "A subdomain is required to publish the catalog" } });
    expect(await setCatalogPublication({ published: true }, access, { savePublication: async () => err(down), readCatalogSettings: stored(null) } as never)).toEqual({ success: false, error: down });
    expect(await setCatalogPublication({ published: true }, access, { savePublication: async () => ok("saved"), readCatalogSettings: async () => err(down) } as never)).toEqual({ success: false, error: down });
  });
});

describe("continuing to checkout", () => {
  test("only a published catalog creates the order, and a failed publication read stops it", async () => {
    let created = 0;
    const deps = (read: () => Promise<unknown>) => ({ readPublished: read, createCatalogOrder: async () => { created += 1; return ok({ id: "o1" }); } }) as never;
    const input = { orderId: "o1", lines: [] } as never;
    expect(await continueToCheckout(input, access, deps(async () => ok(false)))).toEqual({ success: false, error: { code: "CATALOG_UNAVAILABLE", message: "Catalog is not published" } });
    expect(await continueToCheckout(input, access, deps(async () => err(down)))).toEqual({ success: false, error: down });
    expect(created).toBe(0);
    expect(await continueToCheckout(input, access, deps(async () => ok(true)))).toEqual({ success: true, data: { id: "o1" } });
    expect(created).toBe(1);
  });
});
