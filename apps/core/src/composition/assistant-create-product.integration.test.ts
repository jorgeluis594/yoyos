import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { err } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { PhotoLinkPorts } from "@core/src/features/assistants/application/product-write-ports";
import { readWriteAudits } from "@core/src/features/assistants/infrastructure/write-audit-repository";
import { touchConnection } from "@core/src/features/assistants/infrastructure/connection-access-repository";
import { createCreateProductTool, type CreateProductToolInput } from "@core/src/features/assistants/presentation/tools/create-product-tool";
import { createCreateProductCapabilities, createProductCapabilityPorts, type CreateProductCapabilityPorts } from "@core/src/composition/assistant-create-product-capabilities";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import type { CreateProductInput } from "@core/src/features/assistants/application/create-product-by-assistant";

const suffix = randomUUID();
const companyId = randomUUID() as CompanyId;
const userId = `create-user-${suffix}` as UserId;
const connectionId = randomUUID() as AssistantConnectionId;
const clientId = `create-client-${suffix}` as OAuthClientId;

const access: AssistantAccess = {
  companyId, userId, connectionId, scopes: ["orders:read", "products:read", "product_photos:read", "products:write"], lastUsedAt: null,
  oauthClientId: clientId, agentName: null, returnTarget: { kind: "web", domain: "claude.ai" }, authorizedByUserId: userId,
};

/** Stores each link as an image of the store without a network: the real import is the T4 module's. */
const photos: PhotoLinkPorts = {
  async importLinks(links) {
    return Promise.all(links.map(async (link) => {
      const id = randomUUID();
      await prisma.image.create({ data: { id, storageKey: `images/${id}`, sourceUrl: link } });
      return { kind: "imported" as const, link, image: { imageId: id, url: `https://img.test/${id}`, sourceUrl: link as PhotoLink } };
    }));
  },
};

const withPorts = (overrides: Partial<CreateProductCapabilityPorts> = {}) => createCreateProductCapabilities({ ...createProductCapabilityPorts, photos, ...overrides });
const toolWith = (overrides: Partial<CreateProductCapabilityPorts> = {}) => {
  const deps = withPorts(overrides);
  return { deps, tool: createCreateProductTool(deps) };
};

const blusa = (overrides: Partial<CreateProductToolInput> = {}): CreateProductToolInput => ({
  clave: `key-${randomUUID()}`, nombre: "Blusa lino", en_catalogo: "sí", categorias: ["blusas"],
  fotos: ["https://proveedor.test/a.jpg", "https://proveedor.test/b.jpg"],
  opciones: [{ nombre: "Talla", valores: ["S", "M"] }], variantes: [{ valores: ["S"], precio: "59.90", stock: 2 }, { valores: ["M"], precio: "59.90", stock: 2 }], ...overrides,
});

const count = <T>(read: () => Promise<T>) => withTenantIsolation(companyId, async () => await read());
const productsNamed = (name: string) => count(() => prisma.product.count({ where: { name } }));
const keys = () => count(() => prisma.assistantCreateKey.count());
const audits = () => count(() => prisma.assistantWriteAudit.count());

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Tienda Rosa", country: "PE" } });
    await systemPrisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    await prisma.assistantConnection.create({ data: { id: connectionId, authorizedByUserId: userId, oauthClientId: clientId, returnKind: "web", returnDomain: "claude.ai", scopes: access.scopes as string[], authorizedAt: new Date("2026-12-01T00:00:00Z") } });
    await prisma.productCategory.create({ data: { id: randomUUID(), name: "Blusas", normalizedName: "blusas" } });
  });
});

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await prisma.assistantWriteAudit.deleteMany({});
    await prisma.assistantCreateKey.deleteMany({});
    await deleteSeededProducts();
    await prisma.productCategoryAssignment.deleteMany({});
    await prisma.productCategory.deleteMany({});
    await prisma.image.deleteMany({});
    await prisma.assistantConnection.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await systemPrisma.user.deleteMany({ where: { id: userId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.$disconnect();
});

describe("crear_producto with a real database", () => {
  test("crear_producto creates the product, the key and one audit row in one transaction", async () => {
    const { tool } = toolWith();
    const input = blusa({ nombre: "Blusa creada" });
    const run = await tool.run(tool.inputSchema.parse(input), access);
    expect(run.success).toBe(true);
    if (!run.success) return;
    const { output } = run.data;
    expect(output.resumen[0]).toMatch(/^Se creó Blusa creada con 2 variantes \(S y M\) a S\/ 59\.90\.$/);
    expect(output.fotos?.map((photo) => photo.lugar)).toEqual(["1.ª foto general (principal)", "2.ª foto general"]);
    expect(await productsNamed("Blusa creada")).toBe(1);
    expect(await keys()).toBeGreaterThanOrEqual(1);
    const stored = await count(() => prisma.product.findFirst({ where: { name: "Blusa creada" }, include: { variants: true, photos: { orderBy: { position: "asc" } } } }));
    expect(stored?.variants).toHaveLength(2);
    expect(stored?.photos).toHaveLength(2);
    const audit = await withTenantIsolation(companyId, () => readWriteAudits(stored!.id));
    expect(audit).toMatchObject({ success: true, data: [{
      operation: "create_product", productId: stored!.id, connection: { id: connectionId, oauthClientId: clientId }, variant: null,
      photoSources: [{ link: "https://proveedor.test/a.jpg" }, { link: "https://proveedor.test/b.jpg" }],
    }] });
    // The same key and inputs replay the answer and write nothing more.
    const before = { audits: await audits(), keys: await keys() };
    const replay = await tool.run(tool.inputSchema.parse(input), access);
    expect(replay).toMatchObject({ success: true, data: { output: { avisos: [expect.stringContaining("no se creó otro producto")] } } });
    expect(await productsNamed("Blusa creada")).toBe(1);
    expect({ audits: await audits(), keys: await keys() }).toEqual(before);
  });

  test("a failing audit insert leaves no product and no key", async () => {
    const { tool } = toolWith({ recordWrite: async () => err({ code: "PERSISTENCE_UNAVAILABLE", message: "audit" }) });
    const before = { keys: await keys(), audits: await audits() };
    const run = await tool.run(tool.inputSchema.parse(blusa({ nombre: "Blusa sin auditoria" })), access);
    expect(run).toMatchObject({ success: false, error: { code: "FAILURE" } });
    expect(await productsNamed("Blusa sin auditoria")).toBe(0);
    expect({ keys: await keys(), audits: await audits() }).toEqual(before);
  });

  test("two concurrent creates with the same key create one product", async () => {
    const { tool } = toolWith();
    const input = tool.inputSchema.parse(blusa({ nombre: "Blusa concurrente" }));
    const [first, second] = await Promise.all([tool.run(input, access), tool.run(input, access)]);
    expect(first.success && second.success).toBe(true);
    expect(await productsNamed("Blusa concurrente")).toBe(1);
    const notices = [first, second].flatMap((run) => (run.success ? run.data.output.avisos : []));
    expect(notices).toHaveLength(1);
  });

  test("a create holding its lock does not block the connection's last-used update", async () => {
    let reached!: () => void;
    const holding = new Promise<void>((resolve) => { reached = resolve; });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { deps } = toolWith({
      create: async (input, _userId, stock) => { const created = await createProductCapabilityPorts.create(input, userId, stock); reached(); await gate; return created; },
    });
    const input = { key: `key-${randomUUID()}`, name: "Blusa retenida", description: null, hidden: false, categoryNames: [], photoLinks: [], options: [], variants: [{ values: [], price: "10", stock: 1 }] } satisfies CreateProductInput;
    const creating = deps.create(input, access);
    await holding;
    const touched = await Promise.race([
      withTenantIsolation(companyId, () => touchConnection(connectionId, new Date())).then(() => "touched"),
      new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 1500)),
    ]);
    release();
    expect(touched).toBe("touched");
    expect((await creating).success).toBe(true);
  });

  test("five parallel creates of different products from one connection all succeed", async () => {
    const { tool } = toolWith();
    const runs = await Promise.all(Array.from({ length: 5 }, (_, index) =>
      tool.run(tool.inputSchema.parse(blusa({ nombre: `Blusa paralela ${index}`, fotos: [], variantes: [{ valores: ["S"], precio: "30", stock: 1, sku: `PAR-${suffix}-${index}` }], opciones: [{ nombre: "Talla", valores: ["S"] }] })), access)));
    expect(runs.every((run) => run.success)).toBe(true);
    for (let index = 0; index < 5; index += 1) expect(await productsNamed(`Blusa paralela ${index}`)).toBe(1);
  });

  test("two parallel keyless creates of the same product create one and refuse the twin", async () => {
    const { deps } = toolWith();
    const input = { key: null, name: "Blusa gemela", description: null, hidden: false, categoryNames: [], photoLinks: [], options: [], variants: [{ values: [], price: "10", stock: 1 }] } satisfies CreateProductInput;
    const results = await Promise.all([deps.create(input, access), deps.create(input, access)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    const refused = results.find((result) => !result.success);
    expect(refused).toMatchObject({ success: false, error: { code: "TWIN_CREATED", productName: "Blusa gemela" } });
    expect(await productsNamed("Blusa gemela")).toBe(1);
  });

  test("a refused create stores no product data and lists the products problems", async () => {
    const { tool } = toolWith();
    const run = await tool.run(tool.inputSchema.parse(blusa({ nombre: "Blusa rechazada", categorias: ["Inexistente"], variantes: [{ valores: ["S"], precio: "39.999", stock: 1 }, { valores: ["M"], precio: "10", stock: 1 }] })), access);
    expect(run).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
    const message = run.success ? "" : run.error.message;
    expect(message).toContain("Tu tienda no tiene la categoría \"Inexistente\". Categorías de tu tienda: Blusas.");
    expect(message).toContain("tiene precio S/ 39.999: usa como máximo dos decimales.");
    expect(message).toContain("No se creó nada.");
    expect(await productsNamed("Blusa rechazada")).toBe(0);
  });

  test("refuses a keyless create of «blusa  LINO» 30 seconds after «Blusa lino» and names the existing product", async () => {
    const { deps } = toolWith();
    const base = { key: null, description: null, hidden: false, categoryNames: [], photoLinks: [], options: [], variants: [{ values: [], price: "10", stock: 1 }] } satisfies Omit<CreateProductInput, "name">;
    expect((await deps.create({ ...base, name: "Blusa lino espaciada" }, access)).success).toBe(true);
    const twin = await deps.create({ ...base, name: "blusa  LINO  ESPACIADA" }, access);
    expect(twin).toMatchObject({ success: false, error: { code: "TWIN_CREATED", productName: "Blusa lino espaciada" } });
    expect(await productsNamed("Blusa lino espaciada")).toBe(1);
  });

  test("two parallel keyless creates differing only in inner spaces create one and refuse the twin", async () => {
    const { deps } = toolWith();
    const base = { key: null, description: null, hidden: false, categoryNames: [], photoLinks: [], options: [], variants: [{ values: [], price: "10", stock: 1 }] } satisfies Omit<CreateProductInput, "name">;
    const results = await Promise.all([deps.create({ ...base, name: "Blusa doble" }, access), deps.create({ ...base, name: "blusa   DOBLE" }, access)]);
    expect(results.filter((result) => result.success)).toHaveLength(1);
    expect(results.find((result) => !result.success)).toMatchObject({ error: { code: "TWIN_CREATED" } });
  });
});

test("Crear producto without a warehouse puts the stock in the main branch's and says so", async () => {
  const switches = createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
  await switches.setFeature(companyId, branchesFeature, true);
  await count(() => prisma.warehouse.create({ data: { id: randomUUID(), name: "Surco", nameKey: "surco" } }));
  const { tool } = toolWith();
  const run = async (input: CreateProductToolInput) => await count(async () => await tool.run(tool.inputSchema.parse(input), access)) as never as
    { success: boolean; error?: { message: string }; data: { output: { avisos: string[] } } };

  const unnamed = await run(blusa({ nombre: "Falda sin almacén" }));
  expect(unnamed.data.output.avisos).toContain("El stock inicial quedó en el almacén Principal, el de la sucursal principal.");

  const unknown = await run(blusa({ nombre: "Falda perdida", almacen: "Gamarra" }));
  expect(unknown.error?.message).toBe('La tienda no tiene el almacén "Gamarra". Almacenes: Principal, Surco. No se creó nada.');
  expect(await productsNamed("Falda perdida")).toBe(0);

  const named = await run(blusa({ nombre: "Falda de Surco", almacen: "surco" }));
  expect(named.data.output.avisos).toContain("El stock inicial quedó en el almacén Surco.");
  const units = await count(() => prisma.warehouseStock.findMany({ where: { variant: { product: { name: "Falda de Surco" } } }, select: { quantity: true, warehouse: { select: { name: true } } } }));
  expect(units.map((row) => [row.warehouse.name, Number(row.quantity)])).toEqual([["Surco", 2], ["Surco", 2]]);
  // The cleanup deletes the company, which the switched-on feature would hold.
  await switches.setFeature(companyId, branchesFeature, false);
});
