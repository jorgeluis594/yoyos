import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { signJWT } from "better-auth/plugins";
import { auth, authIssuer, mcpResourceUrl } from "@core/src/shared/infrastructure/auth";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";
import type { PhotoLink } from "@core/src/features/assistants/domain/photo-link";
import type { PhotoLinkPorts } from "@core/src/features/assistants/application/product-write-ports";
import { editProductByAssistant } from "@core/src/features/assistants/application/edit-product-by-assistant";
import { createCreateProductTool } from "@core/src/features/assistants/presentation/tools/create-product-tool";
import { createEditProductTool } from "@core/src/features/assistants/presentation/tools/edit-product-tool";
import { createEditVariantTool } from "@core/src/features/assistants/presentation/tools/edit-variant-tool";
import { createProductWritesModule } from "@core/src/features/assistants/presentation/tools/product-writes-module";
import { readOnlyWriteMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { createAssistantMcpRoutes } from "@core/src/composition/assistant-server";
import { toolModules } from "@core/src/composition/assistant-tools";
import { createCreateProductCapabilities, createProductCapabilityPorts } from "@core/src/composition/assistant-create-product-capabilities";
import { editProductDependencies } from "@core/src/composition/assistant-edit-product-capabilities";
import { editVariantToolDependencies } from "@core/src/composition/assistant-edit-variant-capabilities";

const suffix = randomUUID();
const clientId = `product-writes-client-${suffix}`;
type Store = { companyId: string; userId: string; connectionId: string };
const writer: Store = { companyId: randomUUID(), userId: `writer-${suffix}`, connectionId: randomUUID() };
const reader: Store = { companyId: randomUUID(), userId: `reader-${suffix}`, connectionId: randomUUID() };

/** Stores each link as an image of the store without a network: the guarded import is the T4 module's own test. */
const photos: PhotoLinkPorts = {
  async importLinks(links) {
    return Promise.all(links.map(async (link) => {
      const id = randomUUID();
      await prisma.image.create({ data: { id, storageKey: `images/${id}`, sourceUrl: link } });
      return { kind: "imported" as const, link, image: { imageId: id, url: `https://img.test/${id}`, sourceUrl: link as PhotoLink } };
    }));
  },
};
const quietLog = { info: () => undefined, error: () => undefined };
const writeModule = createProductWritesModule({
  createProduct: createCreateProductTool(createCreateProductCapabilities({ ...createProductCapabilityPorts, photos })),
  editProduct: createEditProductTool({
    appLink: (productId) => `${authIssuer}/products/${productId}`,
    edit: (input, access) => editProductByAssistant(input, access, editProductDependencies(() => access.companyId, { ...photos })),
    log: quietLog,
  }),
  editVariant: createEditVariantTool(editVariantToolDependencies),
});
// The real modules, with the write module bound to the local photo import.
const modules = [...toolModules.filter((module) => module.access !== "write"), writeModule];

const servers: Server[] = [];
let base: string;
async function serve(): Promise<string> {
  const api = express();
  api.use(createAssistantMcpRoutes(modules));
  const server = api.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

async function mint(subject: string) {
  const now = Math.floor(Date.now() / 1000);
  return signJWT({ context: await auth.$context } as never, {
    options: {}, header: { typ: "at+jwt" },
    payload: { sub: subject, aud: mcpResourceUrl, client_id: clientId, azp: clientId, scope: "orders:read products:read product_photos:read products:write offline_access", iss: authIssuer, iat: now, exp: now + 3600, jti: randomUUID() },
  } as never);
}

type Structured = { resumen: string[]; producto: { id: string; nombre: string }; fotos?: { id: string; lugar: string; direccion: string | null }[]; avisos: string[] };
type ToolResult = { isError?: boolean; structuredContent?: Structured; content: { text: string }[] };
async function rpc(store: Store, method: string, params: unknown): Promise<{ result?: never } & Record<string, never>> {
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18", authorization: `Bearer ${await mint(store.userId)}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await response.text();
  const data = response.headers.get("content-type")?.includes("text/event-stream") ? text.split("\n").find((line) => line.startsWith("data:"))?.slice(5) ?? "" : text;
  const body = JSON.parse(data);
  if (!body.result) throw new Error(`${response.status} ${data}`);
  return body.result;
}
const call = (store: Store, name: string, args: unknown) => rpc(store, "tools/call", { name, arguments: args }) as unknown as Promise<ToolResult>;

async function createStore(store: Store, name: string, scopes: string[]) {
  await withTenantIsolation(store.companyId, async () => {
    await createTestCompany({ data: { id: store.companyId, name, country: "PE" } });
    await systemPrisma.user.create({ data: { id: store.userId, name, email: `${store.userId}@example.test`, emailVerified: true, companyId: store.companyId, companyRole: "admin" } });
    await prisma.assistantConnection.create({ data: {
      id: store.connectionId, authorizedByUserId: store.userId, oauthClientId: clientId, agentName: "Claude", returnKind: "web", returnDomain: "claude.ai", scopes, authorizedAt: new Date(Date.now() - 1000),
    } });
  });
}

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  base = await serve();
  await createStore(writer, "Tienda Rosa", ["orders:read", "products:read", "product_photos:read", "products:write"]);
  await createStore(reader, "Tienda Luis", ["orders:read", "products:read", "product_photos:read"]);
});

afterAll(async () => {
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  for (const store of [writer, reader]) {
    await withTenantIsolation(store.companyId, async () => {
      await prisma.assistantWriteAudit.deleteMany({});
      await prisma.assistantCreateKey.deleteMany({});
      await deleteSeededProducts();
      await prisma.productCategoryAssignment.deleteMany({});
      await prisma.productCategory.deleteMany({});
      await prisma.image.deleteMany({});
      await prisma.assistantConnection.deleteMany({});
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      // The account goes before its company: a linked account keeps its role, so the company cannot be deleted from under it.
      await systemPrisma.user.deleteMany({ where: { id: store.userId } });
      await prisma.company.deleteMany({ where: { id: store.companyId } });
    });
  }
  await systemPrisma.$disconnect();
});

describe("the product write tools through /mcp", () => {
  test("a full create, edit and variant edit through /mcp with a write connection", async () => {
    const listed = await rpc(writer, "tools/list", {}) as unknown as { tools: { name: string }[] };
    expect(listed.tools.map((tool) => tool.name).slice(-3)).toEqual(["crear_producto", "editar_producto", "editar_variante"]);
    expect(listed.tools).toHaveLength(11);

    const created = await call(writer, "crear_producto", {
      clave: `key-${randomUUID()}`, nombre: "Blusa lino", en_catalogo: "sí", fotos: ["https://proveedor.test/a.jpg", "https://proveedor.test/b.jpg"],
      opciones: [{ nombre: "Talla", valores: ["S", "M"] }], variantes: [{ valores: ["S"], precio: "59.90", stock: 2, sku: "BL-S" }, { valores: ["M"], precio: "59.90", stock: 2, sku: "BL-M" }],
    });
    expect(created.isError, created.content[0]?.text).toBeFalsy();
    const productId = created.structuredContent!.producto.id;
    expect(created.structuredContent!.fotos?.map((photo) => photo.lugar)).toEqual(["1.ª foto general (principal)", "2.ª foto general"]);

    const edited = await call(writer, "editar_producto", { producto: productId, nombre: "Blusa de lino", precio: "64.90", agregar_fotos: ["https://proveedor.test/c.jpg"] });
    expect(edited.isError, edited.content[0]?.text).toBeFalsy();
    expect(edited.structuredContent!.producto.nombre).toBe("Blusa de lino");
    expect(edited.structuredContent!.resumen.join(" ")).toContain("S/ 59.90 → S/ 64.90");
    expect(edited.structuredContent!.fotos?.some((photo) => photo.lugar === "3.ª foto general")).toBe(true);

    const variant = await call(writer, "editar_variante", { producto: productId, variante: "M", stock: 5 });
    expect(variant.isError, variant.content[0]?.text).toBeFalsy();
    expect(variant.structuredContent!.resumen[0]).toBe("Blusa de lino M: stock 2 → 5.");

    const viewed = await call(writer, "ver_producto", { producto: productId });
    expect(JSON.stringify(viewed.structuredContent)).toContain("Blusa de lino");

    const stored = await withTenantIsolation(writer.companyId, async () => ({
      product: await prisma.product.findFirst({ where: { id: productId } }),
      audits: await prisma.assistantWriteAudit.count(),
      photos: await prisma.image.count(),
    }));
    expect(stored.product?.name).toBe("Blusa de lino");
    expect(stored.audits).toBe(3);
    expect(stored.photos).toBe(3);
  });

  test("a read-only connection that calls a write tool gets the permission text and nothing changes", async () => {
    const refused = await call(reader, "crear_producto", { nombre: "Polo", en_catalogo: "sí", variantes: [{ precio: "10", stock: 1 }] });
    expect(refused.isError).toBe(true);
    expect(refused.content[0]?.text).toContain(readOnlyWriteMessage);
    const count = await withTenantIsolation(reader.companyId, async () => await prisma.product.count());
    expect(count).toBe(0);
  });
});
