import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { err, ok } from "@shared/functional";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { AssistantScope } from "@core/src/features/assistants/domain/scopes";
import { annotationsOf, checkToolModules, createToolRegistry } from "@core/src/features/assistants/presentation/tool-registry";
import type { RegisteredTool, ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";

type Output = { total: number };

function fixtureTool(overrides: Partial<RegisteredTool<Record<string, never>, Output>> = {}): RegisteredTool<Record<string, never>, Output> {
  return {
    name: "buscar_de_prueba", title: "Buscar de prueba", description: "Busca registros de prueba y devuelve su total.",
    inputSchema: z.strictObject({}), outputSchema: z.strictObject({ total: z.number() }),
    sampleOutputs: [{ total: 1 }],
    run: async () => ok({ output: { total: 1 }, empty: false }),
    ...overrides,
  };
}

const moduleWith = (instructions: string, tool = fixtureTool()): ToolModule =>
  ({ scopes: ["orders:read"], access: "read", instructions, readFailureMessage: "No pudimos leer los datos de prueba.", tools: [tool] });

describe("checkToolModules language rule", () => {
  test("accepts a module that leaves the language to the general instructions", () => {
    expect(checkToolModules([moduleWith("Las herramientas de prueba solo leen.")])).toEqual([]);
  });

  test("reports a module whose instructions say to answer in Spanish", () => {
    expect(checkToolModules([moduleWith("Responde siempre en español.")]).join(" ")).toContain("en español");
    expect(checkToolModules([moduleWith("Responde EN ESPANOL siempre.")]).length).toBe(1);
  });

  test("reports a description that says to quote a reason «tal cual»", () => {
    const tool = fixtureTool({ description: "Busca registros y responde en Español con el motivo." });
    expect(checkToolModules([moduleWith("Solo lee.", tool)]).join(" ")).toContain("en español");
    expect(checkToolModules([moduleWith("Cítalo tal cual.")]).join(" ")).toContain("tal cual");
    const quoting = fixtureTool({ description: "Devuelve el motivo; repítelo TAL CUAL al dueño." });
    expect(checkToolModules([moduleWith("Solo lee.", quoting)]).join(" ")).toContain("tal cual");
  });

  test("reports a title that says to answer in Spanish", () => {
    const tool = fixtureTool({ title: "Buscar en español" });
    expect(checkToolModules([moduleWith("Solo lee.", tool)]).join(" ")).toContain("en español");
  });
});

describe("the reading-failure text of each module", () => {
  const access: AssistantAccess = {
    companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId,
    connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId, ...auditAccessData, scopes: ["orders:read", "products:read"], lastUsedAt: null,
  };
  const orders = { ...(moduleWith("Pedidos.", fixtureTool({ name: "buscar_pedidos_prueba", title: "Pedidos de prueba" })) as Extract<ToolModule, { access: "read" }>), readFailureMessage: "No pudimos leer tus pedidos en este momento." };
  const products: ToolModule = {
    scopes: ["products:read"], access: "read", instructions: "Productos.", readFailureMessage: "No pudimos leer tus productos en este momento.",
    tools: [fixtureTool({ name: "buscar_productos_prueba", title: "Productos de prueba", run: async () => { throw new Error("boom"); } })],
  };
  const ordersBroken: ToolModule = {
    ...orders, tools: [fixtureTool({ name: "buscar_pedidos_prueba", title: "Pedidos de prueba", run: async () => ok({ output: { total: "uno" } as never, empty: false }) })],
  };

  async function call(modules: readonly ToolModule[], name: string) {
    const server = createToolRegistry({
      modules, toolCallLimit: 60, writeLimit: 20, now: () => 0,
      answer: { allowCall: () => ({ allowed: true }), allowWrite: () => ({ allowed: true }), touchConnection: async () => ok(null), clock: () => new Date("2026-10-30T12:00:00Z") },
    }).createServer(access);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const result = await client.callTool({ name, arguments: {} });
    await client.close();
    await server.close();
    return result;
  }

  test("answers a product tool's thrown read with the products reading-failure text", async () => {
    const result = await call([ordersBroken, products], "buscar_productos_prueba");
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "No pudimos leer tus productos en este momento." }]);
  });

  test("answers an order tool's invalid output with the orders reading-failure text", async () => {
    const result = await call([ordersBroken, products], "buscar_pedidos_prueba");
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "No pudimos leer tus pedidos en este momento." }]);
  });

  test("reports a module whose reading-failure text is empty", () => {
    expect(checkToolModules([{ ...orders, readFailureMessage: "  " }]).join(" ")).toContain("reading-failure message");
  });
});

describe("a module that requires several scopes", () => {
  const holding = (scopes: AssistantAccess["scopes"]): AssistantAccess => ({
    companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId,
    connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId, ...auditAccessData, scopes, lastUsedAt: null,
  });
  const orders = moduleWith("Pedidos.", fixtureTool({ name: "buscar_pedidos_prueba", title: "Pedidos de prueba" }));
  const sales: ToolModule = {
    scopes: ["orders:read", "products:read"], access: "read", instructions: "Ventas de prueba.", readFailureMessage: "No pudimos leer tus ventas en este momento.",
    tools: [fixtureTool({ name: "resumen_de_prueba", title: "Resumen de prueba" })],
  };

  async function listed(scopes: AssistantAccess["scopes"]) {
    const server = createToolRegistry({
      modules: [orders, sales], toolCallLimit: 60, writeLimit: 20, now: () => 0,
      answer: { allowCall: () => ({ allowed: true }), allowWrite: () => ({ allowed: true }), touchConnection: async () => ok(null), clock: () => new Date("2026-10-30T12:00:00Z") },
    }).createServer(holding(scopes));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    const instructions = client.getInstructions() ?? "";
    await client.close();
    await server.close();
    return { names, instructions };
  }

  test("offers a module that requires orders and products only to a connection holding both scopes", async () => {
    const both = await listed(["orders:read", "products:read"]);
    expect(both.names).toEqual(["buscar_pedidos_prueba", "resumen_de_prueba"]);
    expect(both.instructions).toContain("Ventas de prueba.");
    expect((await listed(["products:read"])).names).toEqual([]);
  });

  test("a connection with only the orders scope sees neither the sales tools nor their instructions paragraph", async () => {
    const only = await listed(["orders:read"]);
    expect(only.names).toEqual(["buscar_pedidos_prueba"]);
    expect(only.instructions).toContain("Pedidos.");
    expect(only.instructions).not.toContain("Ventas de prueba.");
  });

  test("refuses a module that repeats a scope", () => {
    const repeated: ToolModule = { ...sales, scopes: ["orders:read", "orders:read"] };
    expect(checkToolModules([repeated]).join(" ")).toContain("orders:read+orders:read repeats a scope");
    expect(checkToolModules([sales])).toEqual([]);
  });
});

describe("write modules", () => {
  const writeScopes: [AssistantScope, ...AssistantScope[]] = ["products:read", "product_photos:read", "products:write"];
  const writerAccess: AssistantAccess = {
    companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId,
    connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId, ...auditAccessData, scopes: writeScopes, lastUsedAt: null,
  };
  const writeTool = (overrides: Partial<RegisteredTool<Record<string, never>, Output>> = {}) =>
    fixtureTool({ name: "crear_de_prueba", title: "Crear de prueba", description: "Crea un registro de prueba y devuelve su total.", ...overrides });
  const writeModule = (tool = writeTool(), overrides: Partial<Extract<ToolModule, { access: "write" }>> = {}): ToolModule => ({
    scopes: writeScopes, access: "write", instructions: "Las herramientas de escritura de prueba cambian datos de prueba.",
    failureMessage: "El cambio no se pudo guardar. No se aplicó nada.", answerFailureMessage: "El cambio se guardó, pero no se pudo preparar la respuesta.", tools: [tool], ...overrides,
  });

  async function connectTo(modules: readonly ToolModule[], answer: Partial<Parameters<typeof createToolRegistry>[0]["answer"]> = {}, connectionAccess = writerAccess) {
    const registry = createToolRegistry({
      modules, toolCallLimit: 60, writeLimit: 20, now: () => 0,
      answer: { allowCall: () => ({ allowed: true }), allowWrite: () => ({ allowed: true }), touchConnection: async () => ok(null), clock: () => new Date("2026-10-30T12:00:00Z"), ...answer },
    });
    const server = registry.createServer(connectionAccess);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    return { registry, client, close: async () => { await client.close(); await server.close(); } };
  }

  test("derives the write annotations for a write module", async () => {
    const { client, close } = await connectTo([writeModule()]);
    const [tool] = (await client.listTools()).tools;
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
    await close();
    expect(annotationsOf("read")).toMatchObject({ readOnlyHint: true, destructiveHint: false });
  });

  test("accepts a write module with the write scope", () => {
    expect(checkToolModules([writeModule()])).toEqual([]);
  });

  test("refuses a read module that declares a write scope", () => {
    const module = { ...moduleWith("Solo lee."), scopes: ["orders:read", "products:write"] } as ToolModule;
    expect(checkToolModules([module]).join(" ")).toContain("declares a write scope");
  });

  test("refuses a write module without the write scope", () => {
    expect(checkToolModules([writeModule(writeTool(), { scopes: ["products:read"] })]).join(" ")).toContain("must declare products:write");
  });

  test("refuses a write module without its two failure texts", () => {
    expect(checkToolModules([writeModule(writeTool(), { failureMessage: " " })]).join(" ")).toContain("failure message");
    expect(checkToolModules([writeModule(writeTool(), { answerFailureMessage: "" })]).join(" ")).toContain("answer-failure message");
  });

  test("allows write verbs only in write module tool names", () => {
    expect(checkToolModules([writeModule()])).toEqual([]);
    const read = moduleWith("Solo lee.", fixtureTool({ name: "crear_de_prueba", title: "Crear de prueba" }));
    expect(checkToolModules([read]).join(" ")).toContain("names a write action");
  });

  test("refuses the 21st write of a store in one minute with the seconds to wait", async () => {
    let calls = 0;
    const { client, close } = await connectTo([writeModule()], { allowWrite: () => (++calls <= 20 ? { allowed: true } : { allowed: false, retryAfterSeconds: 23 }) });
    for (let index = 0; index < 20; index++) expect((await client.callTool({ name: "crear_de_prueba", arguments: {} })).isError).toBeFalsy();
    const refused = await client.callTool({ name: "crear_de_prueba", arguments: {} });
    expect(refused.isError).toBe(true);
    expect(refused.content).toEqual([{ type: "text", text: "Se alcanzó el límite de 20 cambios por minuto de tu tienda. No reintentes antes de 23 segundos." }]);
    expect(refused._meta).toEqual({ retryAfterSeconds: 23 });
    await close();
  });

  test("lets reads through while the write limit refuses writes", async () => {
    const read = moduleWith("Pedidos.", fixtureTool({ name: "buscar_pedidos_prueba", title: "Pedidos de prueba" }));
    const { client, close } = await connectTo([read, writeModule()], { allowWrite: () => ({ allowed: false, retryAfterSeconds: 9 }) }, { ...writerAccess, scopes: ["orders:read", ...writeScopes] });
    expect((await client.callTool({ name: "crear_de_prueba", arguments: {} })).isError).toBe(true);
    expect((await client.callTool({ name: "buscar_pedidos_prueba", arguments: {} })).isError).toBeFalsy();
    await close();
  });

  test("does not count a call refused by the store limit toward the write limit", async () => {
    const allowWrite = vi.fn(() => ({ allowed: true as const }));
    const { client, close } = await connectTo([writeModule()], { allowCall: () => ({ allowed: false, retryAfterSeconds: 4 }), allowWrite });
    expect((await client.callTool({ name: "crear_de_prueba", arguments: {} })).isError).toBe(true);
    expect(allowWrite).not.toHaveBeenCalled();
    await close();
  });

  test("answers the answer-failure text when a write output breaks its schema", async () => {
    const broken = writeTool({ run: async () => ok({ output: { total: "uno" } as never, empty: false }) });
    const { client, close } = await connectTo([writeModule(broken)]);
    const result = await client.callTool({ name: "crear_de_prueba", arguments: {} });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: "text", text: "El cambio se guardó, pero no se pudo preparar la respuesta." }]);
    await close();
  });

  test("answers the answer-failure text when a committed write could not build its answer", async () => {
    const applied = writeTool({ run: async () => err({ code: "APPLIED_WITHOUT_ANSWER", message: "x" }) });
    const { client, close } = await connectTo([writeModule(applied)]);
    expect((await client.callTool({ name: "crear_de_prueba", arguments: {} })).content).toEqual([{ type: "text", text: "El cambio se guardó, pero no se pudo preparar la respuesta." }]);
    await close();
  });

  test("answers the nothing-applied text when a write run fails", async () => {
    const thrown = writeTool({ run: async () => { throw new Error("boom"); } });
    const { client, close } = await connectTo([writeModule(thrown)]);
    expect((await client.callTool({ name: "crear_de_prueba", arguments: {} })).content).toEqual([{ type: "text", text: "El cambio no se pudo guardar. No se aplicó nada." }]);
    await close();
  });

  test("lists the write tools only for a connection holding the write scope and exposes their names", async () => {
    const readOnly = await connectTo([writeModule()], {}, { ...writerAccess, scopes: ["products:read", "product_photos:read"] });
    expect((await readOnly.client.listTools()).tools).toEqual([]);
    expect(readOnly.registry.writeToolScopes.get("crear_de_prueba")).toEqual(writeScopes);
    await readOnly.close();
  });
});
