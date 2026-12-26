import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { RegisteredTool, ToolRun, ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import {
  createProductToolName, type CreateByAssistantError, type CreateOutcome, type CreateProductInput,
} from "@core/src/features/assistants/application/create-product-by-assistant";
import type { Display } from "@core/src/features/assistants/domain/order-projection";
import type { ProjectableProduct } from "@core/src/features/assistants/domain/product-projection";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import { placeName, unknownField } from "@core/src/features/assistants/presentation/tools/input-fields";
import { productReadFailureMessage } from "@core/src/features/assistants/presentation/tools/products-texts";
import { writeAnswerFailureMessage, writeFailureMessage } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import {
  createProductDescription, createRefusalMessage, keyReusedMessage, stockPlaceNotice, toCreateAnswer, twinCreatedMessage, type CreateAnswer,
} from "@core/src/features/assistants/presentation/tools/create-product-texts";

const text = z.string();
const price = z.union([
  z.string({ error: "precio debe ser un monto, por ejemplo 59.90." }).trim().min(1, "precio no puede estar vacío.").max(30, "precio admite como máximo 30 caracteres."),
  z.number({ error: "precio debe ser un monto, por ejemplo 59.90." }).finite("precio debe ser un monto, por ejemplo 59.90."),
], { error: "precio debe ser un monto, por ejemplo 59.90." });
const name = (field: string, max: number) => z.string({ error: `${field} debe ser un texto.` }).trim().min(1, `${field} no puede estar vacío.`).max(max, `${field} admite como máximo ${max} caracteres.`);

const optionInput = z.strictObject({
  nombre: name("nombre de la opción", 200),
  valores: z.array(name("cada valor", 200), { error: "valores debe ser una lista de textos." }).min(1, "Cada opción necesita al menos un valor.").max(30, "Una opción admite hasta 30 valores."),
}, unknownField);
const variantInput = z.strictObject({
  valores: z.array(name("cada valor de la variante", 200), { error: "valores debe ser una lista de textos." }).max(3, "Una variante admite hasta 3 valores."),
  precio: price,
  stock: z.number({ error: "stock debe ser un número entero de 0 o más." }).int("stock debe ser un número entero de 0 o más.").min(0, "stock debe ser un número entero de 0 o más.").max(Number.MAX_SAFE_INTEGER, "stock es demasiado grande."),
  sku: name("sku", 200).optional(),
  precio_compra: price.optional(),
}, unknownField);

export const createProductInput = z.strictObject({
  clave: name("clave", 100).optional(),
  nombre: name("nombre", 200),
  descripcion: z.string({ error: "descripcion debe ser un texto." }).max(5000, "descripcion admite como máximo 5000 caracteres.").optional(),
  en_catalogo: z.enum(["sí", "si", "no"], { error: 'en_catalogo es obligatorio: "sí" o "no".' }),
  categorias: z.array(name("cada categoría", 200), { error: "categorias debe ser una lista de nombres." }).max(10, "categorias admite hasta 10 nombres.").optional(),
  fotos: z.array(z.string({ error: "fotos debe ser una lista de links." }).max(4000, "Cada link de fotos admite como máximo 4000 caracteres."), { error: "fotos debe ser una lista de links." }).max(12, "fotos admite hasta 12 links.").optional(),
  opciones: z.array(optionInput, { error: "opciones debe ser una lista." }).max(3, "opciones admite hasta 3 opciones.").optional(),
  variantes: z.array(variantInput, { error: "variantes debe ser una lista." }).min(1, "variantes necesita al menos una variante.").max(100, "variantes admite hasta 100 variantes."),
  almacen: placeName("almacen").optional(),
}, unknownField);
export type CreateProductToolInput = z.output<typeof createProductInput>;

export const createProductOutput = z.strictObject({
  resumen: z.array(text).readonly(),
  producto: z.strictObject({ id: text, nombre: text, enlace_yoyos: text, enlace_cliente: text.nullable() }),
  fotos: z.array(z.strictObject({ id: text, lugar: text, direccion: text.nullable() })).readonly().optional(),
  avisos: z.array(text).readonly(),
}) satisfies z.ZodType<CreateAnswer>;
export type CreateProductToolOutput = z.output<typeof createProductOutput>;

/** `mainBranch`: none was named, so it is the main branch's. */
export type CreatedStockPlace = Readonly<{ name: string; mainBranch: boolean }>;
export type InvalidWarehouse = Readonly<{ code: "INVALID_WAREHOUSE"; message: string }>;

/** What the tool needs of the assistants use case; `src/composition/assistant-create-product-capabilities.ts` binds it. */
export type CreateProductToolDependencies = Readonly<{
  /** `warehouse`: where the initial stock went, set for a new product with stock in a store that uses warehouses. `INVALID_WAREHOUSE` carries its text. */
  create: (input: CreateProductInput, access: AssistantAccess) => Promise<Result<CreateOutcome & Readonly<{ warehouse?: CreatedStockPlace }>, CreateByAssistantError | InvalidWarehouse>>;
  appLink: (productId: string) => string;
}>;

/** The parsed tool input as the plain data the use case takes. */
export function toCreateProductInput(input: CreateProductToolInput): CreateProductInput {
  const description = input.descripcion?.trim() ?? "";
  return {
    key: input.clave ?? null, name: input.nombre, description: description === "" ? null : description, hidden: input.en_catalogo === "no",
    categoryNames: input.categorias ?? [], photoLinks: input.fotos ?? [],
    options: (input.opciones ?? []).map((option) => ({ name: option.nombre, values: option.valores })),
    ...input.almacen === undefined ? {} : { warehouse: input.almacen },
    variants: input.variantes.map((variant) => ({
      values: variant.valores, price: variant.precio, stock: variant.stock,
      ...variant.sku === undefined ? {} : { sku: variant.sku }, ...variant.precio_compra === undefined ? {} : { purchasePrice: variant.precio_compra },
    })),
  };
}

const refusal = (code: ToolRunError["code"], message: string): ToolRunError => ({ code, message });

function toRunError(error: CreateByAssistantError | InvalidWarehouse, appLink: CreateProductToolDependencies["appLink"]): ToolRunError {
  switch (error.code) {
    case "INVALID_WAREHOUSE": return refusal("INVALID_INPUT", error.message);
    case "KEY_REUSED": return refusal("INVALID_INPUT", keyReusedMessage(error.productName, appLink(error.productId)));
    case "TWIN_CREATED": return refusal("INVALID_INPUT", twinCreatedMessage(error.productName, appLink(error.productId)));
    case "INVALID_INPUT": return refusal("INVALID_INPUT", createRefusalMessage(error.issues, error.photos));
    case "READ_FAILED": return refusal("FAILURE", productReadFailureMessage);
    case "APPLIED_WITHOUT_ANSWER": return refusal("APPLIED_WITHOUT_ANSWER", writeAnswerFailureMessage);
    case "PERSISTENCE_UNAVAILABLE":
    case "IMAGE_STORAGE_UNAVAILABLE": return refusal("FAILURE", writeFailureMessage);
  }
}

export type CreateProductToolOptions = Readonly<{ display?: Display }>;

export function createCreateProductTool(deps: CreateProductToolDependencies, options: CreateProductToolOptions = {}): RegisteredTool<CreateProductToolInput, CreateProductToolOutput> {
  const context = { display: options.display ?? defaultDisplay, appLink: deps.appLink };
  return {
    name: createProductToolName, title: "Crear producto", description: createProductDescription, inputSchema: createProductInput, outputSchema: createProductOutput,
    sampleOutputs: [worstCaseSample(context)],
    async run(input, access): Promise<ToolRun<CreateProductToolOutput>> {
      const created = await deps.create(toCreateProductInput(input), access);
      if (!created.success) return err(toRunError(created.error, deps.appLink));
      const answer = toCreateAnswer(created.data.source.product, created.data.replayed, context);
      const { warehouse } = created.data;
      return ok({ output: warehouse ? { ...answer, avisos: [...answer.avisos, stockPlaceNotice(warehouse)] } : answer, empty: false });
    },
  };
}

// The budgeted sample: 100 variants at maximum lengths, 10 categories of 40 characters and 12 photos with long addresses, built through the same projection the answer uses.
const long = (length: number, seed = "x") => seed.repeat(length).slice(0, length);
const uuidSample = "0123abcd-0000-4000-8000-000000000000";

function worstCaseSample(context: Readonly<{ display: Display; appLink: (productId: string) => string }>): CreateProductToolOutput {
  const product: ProjectableProduct = {
    id: uuidSample, name: long(200, "Polo "), hidden: false, description: null, categories: Array.from({ length: 10 }, (_, index) => long(40, `Cat${index} `)),
    options: [{ name: "Talla", values: ["S"] }], customerLink: `https://tienda-con-un-nombre-largo.yoyos.lat/productos/${uuidSample}`,
    active: { kind: "some", minSalePrice: { amount: 99_999_999, currency: "PEN" }, hasDifferentPrices: true, totalStock: 99999, soldOut: 99, low: 99, onlyLevel: null, sku: { kind: "several" } },
    variants: Array.from({ length: 100 }, (_, index) => ({
      values: [long(30, `A${index}`), long(30, `B${index}`)], sku: long(100, `SKU${index}`), salePrice: { amount: 99_999_999 - index, currency: "PEN" }, stock: 99999, level: "available" as const,
      purchasePrice: null, isActive: true, searched: false,
    })),
    photos: Array.from({ length: 12 }, (_, index) => ({ id: uuidSample, placement: { kind: "general" as const, position: index }, url: `https://imagenes.yoyos.lat/${long(150, "fotos%2F")}` })),
  };
  return toCreateAnswer(product, true, context);
}
