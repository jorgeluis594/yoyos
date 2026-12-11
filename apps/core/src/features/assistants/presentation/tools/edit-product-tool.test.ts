import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import type { AssistantConnectionId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import { auditAccessData } from "@core/src/features/assistants/application/assistant-fixtures";
import type { EditAnswerSource } from "@core/src/features/assistants/application/edit-product-by-assistant";
import type { AuditableProduct } from "@core/src/features/assistants/domain/write-diff-product";
import { checkToolModules, maxToolOutputBytes } from "@core/src/features/assistants/presentation/tool-registry";
import type { ToolModule } from "@core/src/features/assistants/presentation/tool-module";
import { createEditProductTool, toEditAnswer, type EditProductToolDependencies } from "@core/src/features/assistants/presentation/tools/edit-product-tool";
import { editProductDescription } from "@core/src/features/assistants/presentation/tools/edit-product-texts";
import { isImpersonal, writeAnswerFailureMessage, writeFailureMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";

const access: AssistantAccess = {
  companyId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0002" as CompanyId, userId: "user-1" as UserId, connectionId: "6c0f5d2e-6a63-4a38-9f07-3b8f7a1c0001" as AssistantConnectionId,
  ...auditAccessData, scopes: ["products:read", "product_photos:read", "products:write"], lastUsedAt: null,
};
const productId = "0123abcd-0000-4000-8000-0000000000aa";
const idOf = (n: number) => `0123abcd-0000-4000-8000-00000000000${n}`;
const appLink = (id: string) => `https://app.yoyos.lat/products/${id}`;
const published = { kind: "published" as const, customerBase: "https://rosa.yoyos.lat/productos/" };

const variants = (prices: readonly number[], labels = ["Rojo / S", "Rojo / M", "Rojo / L", "Azul / S", "Azul / M", "Azul / L"]) =>
  prices.map((priceCents, index) => ({ id: `v${index}`, label: labels[index] ?? `V${index}`, active: true, priceCents }));
const product = (overrides: Partial<AuditableProduct> = {}): AuditableProduct => ({
  name: "Blusa lino", description: null, hidden: false, currency: "PEN", categories: ["Blusas"], photoIds: [idOf(1), idOf(2), idOf(3)], variants: variants([5990, 5990, 5990, 5990, 5990, 5990]), ...overrides,
});
const photos = (ids: readonly string[]) => ids.map((imageId) => ({ imageId, url: `https://img.yoyos.lat/${imageId.slice(-1)}.jpg` }));
function source(after: Partial<AuditableProduct>, overrides: Partial<EditAnswerSource> = {}): EditAnswerSource {
  const before = product();
  const next = product(after);
  return { changed: true, productId, before, after: next, photosBefore: photos(before.photoIds), photosAfter: photos(next.photoIds), hidLastOffered: false, storefront: published, ...overrides };
}
const priced = (cents: number[]) => ({ variants: variants(cents) });

describe("toEditAnswer", () => {
  test("answers the name, the price of every variant and the new photo with its place and identifier", () => {
    const answer = toEditAnswer(source({ name: "Blusa de lino", ...priced([6490, 6490, 6490, 6490, 6490, 6490]), photoIds: [idOf(1), idOf(2), idOf(3), idOf(5)] }), appLink);
    expect(answer.resumen).toEqual(["Nombre: Blusa lino → Blusa de lino.", "Precio de 6 variantes: S/ 59.90 → S/ 64.90.", "Se agregó la 4.ª foto general (https://img.yoyos.lat/5.jpg)."]);
    expect(answer.fotos).toEqual([{ id: idOf(5), lugar: "4.ª foto general", direccion: "https://img.yoyos.lat/5.jpg" }]);
    expect(answer.producto).toEqual({ id: productId, nombre: "Blusa de lino", enlace_yoyos: appLink(productId), enlace_cliente: `https://rosa.yoyos.lat/productos/${productId}` });
  });

  test("lists each variant whose previous price differed", () => {
    const before = product({ ...priced([5990, 5990, 6500, 5990, 5990, 6500]) });
    const answer = toEditAnswer({ ...source(priced([6490, 6490, 6490, 6490, 6490, 6490])), before, photosBefore: photos(before.photoIds) }, appLink);
    expect(answer.resumen).toEqual(["Precio de 6 variantes → S/ 64.90. Antes: S/ 59.90, salvo Rojo / L S/ 65.00 y Azul / L S/ 65.00. Ya no tienen precios distintos."]);
  });

  test("counts the first variant's price as the common one on a tie", () => {
    const before = product({ ...priced([5990, 6500]) });
    const answer = toEditAnswer({ ...source(priced([7000, 7000])), before }, appLink);
    expect(answer.resumen[0]).toBe("Precio de 2 variantes → S/ 70.00. Antes: S/ 59.90, salvo Rojo / M S/ 65.00. Ya no tienen precios distintos.");
  });

  test("words the price of a product without options and keeps inactive variants out", () => {
    const only = [{ id: "v0", label: "(sin opciones)", active: true, priceCents: 5990 }, { id: "v1", label: "x", active: false, priceCents: 1000 }];
    const answer = toEditAnswer({ ...source({ variants: only.map((variant) => (variant.active ? { ...variant, priceCents: 6490 } : variant)) }), before: product({ variants: only }) }, appLink);
    expect(answer.resumen).toEqual(["Precio: S/ 59.90 → S/ 64.90."]);
  });

  test("names each removed photo with its former place and address", () => {
    const answer = toEditAnswer(source({ photoIds: [idOf(3), idOf(1)] }), appLink);
    expect(answer.resumen).toEqual([
      "La foto 0123abcd-0000-4000-8000-000000000003 pasó de 3.ª foto general a 1.ª foto general (principal).",
      "La foto 0123abcd-0000-4000-8000-000000000001 pasó de 1.ª foto general (principal) a 2.ª foto general.",
      "Se quitó la 2.ª foto general (https://img.yoyos.lat/2.jpg).",
    ]);
  });

  test("says an address that cannot be built", () => {
    const answer = toEditAnswer({ ...source({ photoIds: [idOf(1)] }), photosBefore: [{ imageId: idOf(1), url: null }, { imageId: idOf(2), url: null }], photosAfter: [{ imageId: idOf(1), url: null }] }, appLink);
    expect(answer.resumen).toEqual(["Se quitó la 2.ª foto general (Esta foto no se pudo obtener)."]);
  });

  test("names the new principal and warns when no general photo is left", () => {
    const moved = toEditAnswer(source({ photoIds: [idOf(3), idOf(1), idOf(2)] }), appLink);
    expect(moved.avisos).toEqual(["La foto principal de Blusa lino ahora es la que era la 3.ª foto general (https://img.yoyos.lat/3.jpg)."]);
    const fresh = toEditAnswer(source({ photoIds: [idOf(7), idOf(1)] }, { photosAfter: photos([idOf(7), idOf(1)]) }), appLink);
    expect(fresh.avisos).toEqual(["La foto principal de Blusa lino ahora es una foto nueva (https://img.yoyos.lat/7.jpg)."]);
    const none = toEditAnswer(source({ photoIds: [] }), appLink);
    expect(none.avisos).toEqual(["Blusa lino se quedó sin fotos generales: su tarjeta del catálogo, el carrito y el checkout mostrarán la inicial. Deja al menos una foto general."]);
    expect(none.resumen).toEqual(photos([idOf(1), idOf(2), idOf(3)]).map((photo, index) => `Se quitó la ${index + 1}.ª foto general${index === 0 ? " (principal)" : ""} (${photo.url}).`));
  });

  test("adds the last-visible notice only for a published catalog", () => {
    const hidden = { hidden: true };
    const notice = "Tu catálogo publicado se quedó sin productos visibles. Tus clientes verán la tienda vacía.";
    expect(toEditAnswer(source(hidden, { hidLastOffered: true }), appLink).avisos).toEqual([notice]);
    expect(toEditAnswer(source(hidden, { hidLastOffered: true, storefront: { kind: "not_published" } }), appLink).avisos).toEqual([]);
    expect(toEditAnswer(source(hidden, { hidLastOffered: true, storefront: null }), appLink).avisos).toEqual([]);
    expect(toEditAnswer(source(hidden, { hidLastOffered: false }), appLink).avisos).toEqual([]);
    expect(toEditAnswer(source(hidden), appLink).resumen).toEqual(["En el catálogo → No está en el catálogo: producto oculto."]);
    expect(toEditAnswer(source(hidden), appLink).producto.enlace_cliente).toBeNull();
  });

  test("answers the categories and clears none with a word", () => {
    expect(toEditAnswer(source({ categories: ["Blusas", "Liquidación"] }), appLink).resumen).toEqual(["Categorías: Blusas → Blusas, Liquidación."]);
    expect(toEditAnswer(source({ categories: [] }), appLink).resumen).toEqual(["Categorías: Blusas → ninguna."]);
  });

  test("shows a changed description before and after cut to 1,000 characters", () => {
    const long = "a".repeat(1500);
    const before = product({ description: long });
    const answer = toEditAnswer({ ...source({ description: null }), before }, appLink);
    expect(answer.resumen).toEqual([`Descripción: ${"a".repeat(1000)}… (la descripción continúa en Yoyos) → (sin descripción).`]);
    expect(toEditAnswer(source({ description: "Fresca" }), appLink).resumen).toEqual(["Descripción: (sin descripción) → Fresca."]);
  });

  test("answers a repeated edit with no change and no notice", () => {
    const answer = toEditAnswer(source({}, { changed: false, hidLastOffered: true }), appLink);
    expect(answer).toEqual({ resumen: ["No había nada que cambiar: Blusa lino ya tenía esos datos."], producto: expect.objectContaining({ id: productId }), avisos: [] });
  });

  test("answers in an impersonal voice", () => {
    const answer = toEditAnswer(source({ name: "Otra", photoIds: [idOf(3)], hidden: true }, { hidLastOffered: true }), appLink);
    for (const line of [...answer.resumen, ...answer.avisos, editProductDescription]) expect(isImpersonal(line)).toBe(true);
  });
});

function dependencies(overrides: Partial<EditProductToolDependencies> = {}) {
  const edit = vi.fn(async () => ok(source({ name: "Blusa de lino" })));
  const log = { error: vi.fn() };
  const tool = createEditProductTool({ appLink, edit: edit as EditProductToolDependencies["edit"], log, ...overrides });
  return { tool, edit, log };
}

describe("editar_producto", () => {
  test("is a strict tool with the write wording and passes the module validator", () => {
    const { tool } = dependencies();
    const module: ToolModule = {
      access: "write", scopes: ["products:read", "product_photos:read", "products:write"], instructions: "Este conector puede cambiar productos.",
      failureMessage: writeFailureMessage, answerFailureMessage: writeAnswerFailureMessage, tools: [tool],
    };
    expect(checkToolModules([module])).toEqual([]);
    expect(tool.name).toBe("editar_producto");
  });

  test("requires one change, refuses both photo inputs and any category creation or delete flag", () => {
    const { tool } = dependencies();
    const parse = (input: unknown) => tool.inputSchema.safeParse(input);
    expect(parse({ producto: productId }).success).toBe(false);
    expect(parse({ producto: productId, descripcion: null }).success).toBe(true);
    expect(parse({ producto: productId, fotos: [], agregar_fotos: ["https://x.pe/a.jpg"] }).success).toBe(false);
    expect(parse({ producto: productId, fotos: [] }).success).toBe(true);
    expect(parse({ producto: productId, agregar_fotos: [] }).success).toBe(false);
    expect(parse({ producto: productId, categorias: ["Nueva"], crear_categorias: true }).success).toBe(false);
    expect(parse({ producto: productId, nombre: "x", eliminar: true }).success).toBe(false);
    expect(parse({ producto: productId, precio: 64.9 }).success).toBe(true);
    expect(parse({ producto: productId, precio: "64.90" }).success).toBe(true);
    expect(parse({ producto: productId, categorias: Array(11).fill("a") }).success).toBe(false);
  });

  test("editar_producto accepts 12 entries in fotos and agregar_fotos and refuses 13", () => {
    const { tool } = dependencies();
    const parse = (input: unknown) => tool.inputSchema.safeParse(input);
    const entries = (length: number) => Array.from({ length }, (_, index) => `https://x.pe/${index}.jpg`);
    expect(parse({ producto: productId, fotos: entries(12) }).success).toBe(true);
    expect(parse({ producto: productId, agregar_fotos: entries(12) }).success).toBe(true);
    const tooManyFotos = parse({ producto: productId, fotos: entries(13) });
    const tooManyAdded = parse({ producto: productId, agregar_fotos: entries(13) });
    expect(tooManyFotos.success).toBe(false);
    expect(tooManyAdded.success).toBe(false);
    expect(tooManyFotos.error?.issues.map((issue) => issue.message)).toContain("fotos admite como máximo 12 entradas.");
    expect(tooManyAdded.error?.issues.map((issue) => issue.message)).toContain("agregar_fotos admite como máximo 12 links.");
  });

  test("sends the plain request to the use case", async () => {
    const { tool, edit } = dependencies();
    await tool.run(tool.inputSchema.parse({ producto: productId.toUpperCase(), nombre: "Blusa de lino", en_catalogo: "no", fotos: [idOf(1)], precio: "64.90", categorias: [] }), access);
    expect(edit).toHaveBeenCalledWith({
      productId, name: "Blusa de lino", inCatalog: false, price: "64.90", categories: [], photos: { mode: "replace", entries: [idOf(1)] },
    }, access);
    await tool.run(tool.inputSchema.parse({ producto: productId, agregar_fotos: ["https://x.pe/a.jpg"], descripcion: null }), access);
    expect(edit).toHaveBeenLastCalledWith({ productId, description: null, photos: { mode: "append", entries: ["https://x.pe/a.jpg"] } }, access);
  });

  test("answers an unknown or non-UUID product with the same text and reads nothing", async () => {
    const edit = vi.fn(async () => err({ code: "PRODUCT_NOT_FOUND" as const, message: "x" }));
    const { tool } = dependencies({ edit });
    const unknown = await tool.run({ producto: productId, nombre: "x" }, access);
    const malformed = await tool.run({ producto: "no-es-uuid", nombre: "x" }, access);
    const expected = { success: false, error: { code: "NOT_FOUND", message: "Ese producto no está en tu tienda. Búscalo con Buscar productos." } };
    expect(unknown).toEqual(expected);
    expect(malformed).toEqual(expected);
    expect(edit).toHaveBeenCalledTimes(1);
  });

  test("lists every problem, each failed link by its position, and says nothing was saved", async () => {
    const { tool } = dependencies({
      edit: async () => err({
        code: "INVALID_INPUT" as const, message: "x",
        issues: [{ reason: "PHOTO_NOT_FOUND" as const, product: "Blusa lino" }],
        photoProblems: [{ position: 2, link: "https://x.pe/p", reason: "not_image" as const }, { position: 3, link: "https://x.pe/a.jpg", reason: "repeated" as const }],
      }),
    });
    const result = await tool.run({ producto: productId, fotos: [] }, access);
    expect(!result.success && result.error.code).toBe("INVALID_INPUT");
    const message = !result.success ? result.error.message : "";
    expect(message.split("\n")).toEqual([
      "Esa foto no es de Blusa lino. Usa los identificadores de Ver producto.",
      "La 2.ª foto que enviaste (https://x.pe/p) no es una imagen JPEG, PNG o WebP: el link abre una página, no la foto.",
      "La 3.ª foto que enviaste (https://x.pe/a.jpg) repite un link anterior: envía cada foto una sola vez.",
      expect.stringContaining("No se guardó nada."),
    ]);
  });

  test("answers a persistence failure with the nothing-applied text and a storage failure with its own", async () => {
    const persistence = dependencies({ edit: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "x" }) });
    expect(await persistence.tool.run({ producto: productId, nombre: "x" }, access)).toEqual({ success: false, error: { code: "FAILURE", message: writeFailureMessage } });
    const storage = dependencies({ edit: async () => err({ code: "IMAGE_STORAGE_UNAVAILABLE" as const, message: "x" }) });
    const result = await storage.tool.run({ producto: productId, nombre: "x" }, access);
    expect(!result.success && result.error.message).toContain("No se aplicó nada");
  });

  test("turns a failure after the commit into an applied-without-answer, never a refusal", async () => {
    const broken = { ...source({}), before: undefined } as unknown as EditAnswerSource;
    const { tool, log } = dependencies({ edit: async () => ok(broken) });
    const result = await tool.run({ producto: productId, nombre: "x" }, access);
    expect(result).toEqual({ success: false, error: { code: "APPLIED_WITHOUT_ANSWER", message: writeAnswerFailureMessage } });
    expect(log.error).toHaveBeenCalledWith("assistant_product_answer_failed", expect.objectContaining({ productId, tool: "editar_producto" }));
  });

  test("editar_producto worst-case output stays within 24 KB", () => {
    const { tool } = dependencies();
    for (const sample of tool.sampleOutputs) {
      expect(tool.outputSchema.safeParse(sample).success).toBe(true);
      expect(Buffer.byteLength(JSON.stringify(sample))).toBeLessThanOrEqual(maxToolOutputBytes);
    }
    const [worst] = tool.sampleOutputs;
    expect(worst?.resumen.length).toBeGreaterThanOrEqual(19);
    expect(worst?.avisos).toHaveLength(2);
  });
});
