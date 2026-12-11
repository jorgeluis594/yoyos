import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { CreateByAssistantError, CreateOutcome, CreateProductInput } from "@core/src/features/assistants/application/create-product-by-assistant";
import type { ProjectableProduct } from "@core/src/features/assistants/domain/product-projection";
import { checkToolModules, maxToolOutputBytes } from "@core/src/features/assistants/presentation/tool-registry";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import { isImpersonal } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { createCreateProductTool, toCreateProductInput } from "@core/src/features/assistants/presentation/tools/create-product-tool";
import { createRefusalMessage, toCreateAnswer } from "@core/src/features/assistants/presentation/tools/create-product-texts";
import { formatMoney } from "@core/src/features/assistants/presentation/display";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  scopes: ["products:read", "product_photos:read", "products:write"], lastUsedAt: null, oauthClientId: "c" as OAuthClientId, agentName: null, returnTarget: { kind: "this_device" }, authorizedByUserId: "user-1" as UserId,
};
const display = { money: formatMoney, date: () => "", dateTime: () => "", day: () => "" };
const appLink = (id: string) => `https://app.test/products/${id}`;
const imageId = (index: number) => `00000000-0000-4000-8000-00000000000${index}`;

function blusa(overrides: Partial<ProjectableProduct> = {}): ProjectableProduct {
  const combos = [["Rojo", "S"], ["Rojo", "M"], ["Rojo", "L"], ["Azul", "S"], ["Azul", "M"], ["Azul", "L"]];
  return {
    id: "p-1", name: "Blusa lino", hidden: false, description: null, categories: ["Blusas"], customerLink: "https://tienda.test/productos/p-1",
    options: [{ name: "Color", values: ["Rojo", "Azul"] }, { name: "Talla", values: ["S", "M", "L"] }],
    active: { kind: "some", minSalePrice: { amount: 59.9, currency: "PEN" }, hasDifferentPrices: false, totalStock: 12, soldOut: 0, low: 0, onlyLevel: null, sku: { kind: "several" } },
    variants: combos.map((values) => ({ values, sku: null, salePrice: { amount: 59.9, currency: "PEN" }, stock: 2, level: "available" as const, purchasePrice: null, isActive: true, searched: false })),
    photos: [0, 1, 2].map((position) => ({ id: imageId(position), placement: { kind: "general" as const, position }, url: `https://img.test/${position}` })),
    ...overrides,
  };
}
const outcome = (product: ProjectableProduct, replayed = false): CreateOutcome => ({ source: { product, storefront: { currency: "PEN", catalog: { kind: "hidden" } } }, replayed });

function toolWith(create: (input: CreateProductInput) => Promise<ReturnType<typeof ok<CreateOutcome>> | ReturnType<typeof err<CreateByAssistantError>>>) {
  return createCreateProductTool({ create: create as never, appLink }, { display });
}
const validInput = {
  clave: "k-1", nombre: "Blusa lino", en_catalogo: "sí" as const, categorias: ["Blusas"], fotos: ["https://a.test/1.jpg"],
  opciones: [{ nombre: "Color", valores: ["Rojo", "Azul"] }], variantes: [{ valores: ["Rojo"], precio: "59.90", stock: 2 }],
};

describe("crear_producto", () => {
  test("answers the create with each photo's place, identifier and address", async () => {
    const tool = toolWith(async () => ok(outcome(blusa())));
    const run = await tool.run(tool.inputSchema.parse(validInput), access);
    expect(run.success).toBe(true);
    if (!run.success) return;
    expect(run.data.output.resumen).toEqual([
      "Se creó Blusa lino con 6 variantes (Rojo / S … Azul / L) a S/ 59.90.", "Stock: 12", "En el catálogo.", "Categorías: Blusas",
    ]);
    expect(run.data.output.fotos).toEqual([
      { id: imageId(0), lugar: "1.ª foto general (principal)", direccion: "https://img.test/0" },
      { id: imageId(1), lugar: "2.ª foto general", direccion: "https://img.test/1" },
      { id: imageId(2), lugar: "3.ª foto general", direccion: "https://img.test/2" },
    ]);
    expect(run.data.output.producto).toEqual({ id: "p-1", nombre: "Blusa lino", enlace_yoyos: "https://app.test/products/p-1", enlace_cliente: "https://tienda.test/productos/p-1" });
    expect(run.data.output.avisos).toEqual([]);
    expect(tool.outputSchema.safeParse(run.data.output).success).toBe(true);
  });

  test("words different prices as a range and says there are no photos", () => {
    const product = blusa({ photos: [], variants: blusa().variants.map((variant, index) => ({ ...variant, salePrice: { amount: index === 0 ? 59.9 : 65, currency: "PEN" } })) });
    const answer = toCreateAnswer(product, false, { display, appLink });
    expect(answer.resumen[0]).toBe("Se creó Blusa lino con 6 variantes (Rojo / S … Azul / L) de S/ 59.90 a S/ 65.00.");
    expect(answer.resumen).toContain("Sin fotos: agrégalas con un link o desde Yoyos.");
    expect(answer.fotos).toBeUndefined();
  });

  test("says the product is hidden and adds the replay notice on a replay", () => {
    const answer = toCreateAnswer(blusa({ hidden: true }), true, { display, appLink });
    expect(answer.resumen).toContain("No está en el catálogo: producto oculto.");
    expect(answer.avisos).toHaveLength(1);
  });

  test("answers in an impersonal voice", async () => {
    const messages = [
      ...toCreateAnswer(blusa(), true, { display, appLink }).resumen, ...toCreateAnswer(blusa(), true, { display, appLink }).avisos,
      createRefusalMessage([{ reason: "DUPLICATE_SKU", sku: "BL-1" }], [{ position: 2, link: "https://a.test/p", reason: "not_image" }, { position: 3, link: "https://a.test/p", reason: "repeated" }]),
      createRefusalMessage([], [{ position: 1, link: "https://a.test/p", reason: "timeout" }]), createRefusalMessage([{ reason: "DUPLICATE_SKU", sku: "BL-1" }], []),
    ];
    const errors: CreateByAssistantError[] = [
      { code: "KEY_REUSED", message: "m", productId: "p-1", productName: "Blusa lino" }, { code: "KEY_REUSED", message: "m", productId: "p-1", productName: null },
      { code: "TWIN_CREATED", message: "m", productId: "p-1", productName: "Blusa lino" }, { code: "APPLIED_WITHOUT_ANSWER", message: "m" },
      { code: "PERSISTENCE_UNAVAILABLE", message: "m" }, { code: "IMAGE_STORAGE_UNAVAILABLE", message: "m" },
    ];
    for (const error of errors) {
      const run = await toolWith(async () => err(error)).run(createCreateProductTool({ create: async () => err(error), appLink }).inputSchema.parse(validInput), access);
      if (!run.success) messages.push(run.error.message);
    }
    expect(messages.length).toBeGreaterThan(10);
    for (const message of messages) expect(isImpersonal(message), message).toBe(true);
  });

  test("words the key and twin refusals with the product's link and the remedy", async () => {
    const tool = toolWith(async () => err({ code: "KEY_REUSED", message: "m", productId: "p-1", productName: "Blusa lino" }));
    const run = await tool.run(tool.inputSchema.parse(validInput), access);
    expect(run).toMatchObject({ success: false, error: { code: "INVALID_INPUT", message: "Esta clave ya se usó para crear Blusa lino con otros datos: https://app.test/products/p-1. No se creó nada. Para crear otro producto, usa una clave nueva." } });
    const twin = toolWith(async () => err({ code: "TWIN_CREATED", message: "m", productId: "p-1", productName: "Blusa lino" }));
    const twinRun = await twin.run(twin.inputSchema.parse(validInput), access);
    expect(twinRun).toMatchObject({ success: false, error: { message: expect.stringContaining("Hace menos de un minuto se creó Blusa lino con las mismas opciones: https://app.test/products/p-1. No se creó otro.") } });
  });

  test("lists each refused link by its position and closes with the remedy", () => {
    const message = createRefusalMessage([], [{ position: 2, link: "https://ig.test/p/1", reason: "not_image" }, { position: 3, link: "https://cdn.test/big.jpg", reason: "too_large" }]);
    expect(message.split("\n")).toEqual([
      "La 2.ª foto que enviaste (https://ig.test/p/1) no es una imagen JPEG, PNG o WebP: el link abre una página, no la foto.",
      "La 3.ª foto que enviaste (https://cdn.test/big.jpg) pesa más de 10 MB.",
      "Las demás fotos estaban bien. No se creó nada. Se puede repetir sin esas fotos, que se suben desde Yoyos, o con otro link que abra la imagen sin iniciar sesión.",
    ]);
  });

  test("maps the input to plain data: hidden from en_catalogo, empty description as none", () => {
    const input = toCreateProductInput(createCreateProductTool({ create: async () => ok(outcome(blusa())), appLink }).inputSchema.parse({ ...validInput, en_catalogo: "no", descripcion: "  " }));
    expect(input).toMatchObject({ key: "k-1", hidden: true, description: null, photoLinks: ["https://a.test/1.jpg"], categoryNames: ["Blusas"] });
  });

  test("requires en_catalogo and at least one variant, and takes no unknown field", () => {
    const { inputSchema } = createCreateProductTool({ create: async () => ok(outcome(blusa())), appLink });
    expect(inputSchema.safeParse({ ...validInput, en_catalogo: undefined }).success).toBe(false);
    expect(inputSchema.safeParse({ ...validInput, variantes: [] }).success).toBe(false);
    expect(inputSchema.safeParse({ ...validInput, moneda: "USD" }).success).toBe(false);
  });

  test("crear_producto accepts 12 photo links and refuses 13 with hasta 12 links", () => {
    const { inputSchema } = createCreateProductTool({ create: async () => ok(outcome(blusa())), appLink });
    const links = (length: number) => Array.from({ length }, (_, index) => `https://a.test/${index}.jpg`);
    expect(inputSchema.safeParse({ ...validInput, fotos: links(12) }).success).toBe(true);
    const refused = inputSchema.safeParse({ ...validInput, fotos: links(13) });
    expect(refused.success).toBe(false);
    expect(refused.error?.issues.map((issue) => issue.message)).toContain("fotos admite hasta 12 links.");
  });

  test("crear_producto worst-case output stays within 24 KB", () => {
    const tool = createCreateProductTool({ create: async () => ok(outcome(blusa())), appLink });
    const sample = tool.sampleOutputs[0]!;
    expect(tool.outputSchema.safeParse(sample).success).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(sample))).toBeLessThan(maxToolOutputBytes);
  });

  test("passes the static validator as a write module", () => {
    const module: ToolModule = {
      scopes: ["products:read", "product_photos:read", "products:write"], access: "write", instructions: "Las herramientas de escritura cambian productos.",
      failureMessage: "No se aplicó nada.", answerFailureMessage: "Se guardó, sin respuesta.", tools: [createCreateProductTool({ create: async () => ok(outcome(blusa())), appLink })],
    };
    expect(checkToolModules([module])).toEqual([]);
  });
});
