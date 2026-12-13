import { z } from "zod";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { RegisteredTool, ToolRun, ToolRunError } from "@core/src/features/assistants/application/answer-tool-call";
import type { EditAnswerSource, EditInvalidInput, EditProductError, EditProductInput, PhotoView, WriteLog } from "@core/src/features/assistants/application/edit-product-by-assistant";
import { editProductToolName } from "@core/src/features/assistants/application/edit-product-by-assistant";
import { placeLabel } from "@core/src/features/assistants/domain/photo-places";
import { maxCombination, maxProductName, type Display } from "@core/src/features/assistants/domain/order-projection";
import { noOptionsLabel, type AuditableProduct } from "@core/src/features/assistants/domain/write-diff-product";
import { display as defaultDisplay } from "@core/src/features/assistants/presentation/display";
import { unknownField } from "@core/src/features/assistants/presentation/tools/input-fields";
import {
  photoRefusalClosing, photoRefusalLine, productNotFoundMessage, repeatedPhotoLinkLine, writeAnswerFailureMessage, writeFailureMessage,
} from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { writeIssueLine } from "@core/src/features/assistants/presentation/tools/write-issue-texts";
import {
  descriptionForAnswer, editProductDescription, lastVisibleNotice, listWithAnd, noGeneralPhotosNotice, photoStorageFailureMessage, unchangedLine, unreadableAddress,
} from "@core/src/features/assistants/presentation/tools/edit-product-texts";

const maxName = 200;
const maxDescriptionInput = 5000;
const maxCategoryName = 40;
const maxPhotoEntry = 2048;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const photoEntry = z.string({ error: "Cada foto debe ser un texto: el id de una foto del producto o un link." }).trim()
  .min(1, "Una foto no puede estar vacía.").max(maxPhotoEntry, `Un link de foto admite como máximo ${maxPhotoEntry} caracteres.`);
const changeFields = ["nombre", "descripcion", "precio", "categorias", "en_catalogo", "agregar_fotos", "fotos"] as const;

const editInput = z.strictObject({
  producto: z.string({ error: "producto debe ser un texto." }).trim().min(1, "producto no puede estar vacío.").max(100, "producto admite como máximo 100 caracteres."),
  nombre: z.string({ error: "nombre debe ser un texto." }).trim().min(1, "nombre no puede estar vacío.").max(maxName, `nombre admite como máximo ${maxName} caracteres.`).optional(),
  descripcion: z.string({ error: "descripcion debe ser un texto, o null para borrarla." }).max(maxDescriptionInput, `descripcion admite como máximo ${maxDescriptionInput} caracteres.`).nullable().optional(),
  precio: z.union([
    z.string({ error: "precio debe ser un monto, por ejemplo 64.90." }).trim().min(1, "precio no puede estar vacío.").max(30, "precio admite como máximo 30 caracteres."),
    z.number({ error: "precio debe ser un monto, por ejemplo 64.90." }).finite("precio debe ser un monto, por ejemplo 64.90."),
  ], { error: "precio debe ser un monto, por ejemplo 64.90." }).optional(),
  categorias: z.array(z.string({ error: "categorias debe ser una lista de nombres." }).trim().min(1, "Una categoría no puede estar vacía.").max(maxCategoryName, `Un nombre de categoría admite como máximo ${maxCategoryName} caracteres.`),
    { error: "categorias debe ser una lista de nombres, o [] para quitarlas todas." }).max(10, "categorias admite como máximo 10 nombres.").optional(),
  en_catalogo: z.enum(["sí", "si", "no"], { error: 'en_catalogo admite "sí" o "no".' }).optional(),
  agregar_fotos: z.array(photoEntry, { error: "agregar_fotos debe ser una lista de links." }).min(1, "agregar_fotos necesita al menos un link; quítalo si no agregas fotos.").max(12, "agregar_fotos admite como máximo 12 links.").optional(),
  fotos: z.array(photoEntry, { error: "fotos debe ser una lista de ids o links." }).max(12, "fotos admite como máximo 12 entradas.").optional(),
}, unknownField)
  .refine((input) => changeFields.some((field) => input[field] !== undefined), "Envía al menos un cambio: nombre, descripcion, precio, categorias, en_catalogo, agregar_fotos o fotos.")
  .refine((input) => input.agregar_fotos === undefined || input.fotos === undefined, "Envía agregar_fotos o fotos, no ambos.");

const text = z.string();
const editOutput = z.strictObject({
  resumen: z.array(text).readonly(),
  producto: z.strictObject({ id: text, nombre: text, enlace_yoyos: text, enlace_cliente: text.nullable() }),
  fotos: z.array(z.strictObject({ id: text, lugar: text, direccion: text.nullable() })).readonly().optional(),
  avisos: z.array(text).readonly(),
});
export type EditProductOutput = z.output<typeof editOutput>;
type Input = z.output<typeof editInput>;

export type EditProductToolDependencies = Readonly<{
  appLink: (productId: string) => string;
  edit: (input: EditProductInput, access: AssistantAccess) => Promise<Result<EditAnswerSource, EditProductError>>;
  log: Pick<WriteLog, "error">;
  display?: Display;
}>;

const addressOf = (url: string | null) => url ?? unreadableAddress;
const placeOf = (position: number) => placeLabel({ kind: "general", position });
const activeOf = (product: AuditableProduct) => product.variants.filter((variant) => variant.active);

/** «En el catálogo» when the product is offered, otherwise the reason it is not. */
function catalogState(product: AuditableProduct): string {
  if (product.hidden) return "No está en el catálogo: producto oculto";
  return activeOf(product).length > 0 ? "En el catálogo" : "No está en el catálogo: sin variantes activas";
}

/** The most common price among the active variants; on a tie, the price of the first variant in variant order. */
function commonPrice(prices: readonly number[]): number {
  const counts = new Map<number, number>();
  for (const price of prices) counts.set(price, (counts.get(price) ?? 0) + 1);
  const highest = Math.max(...counts.values());
  return prices.find((price) => counts.get(price) === highest) ?? 0;
}

function priceLine(before: AuditableProduct, after: AuditableProduct, display: Display): string | null {
  const active = activeOf(before);
  const afterById = new Map(after.variants.map((variant) => [variant.id, variant] as const));
  const [first] = active;
  const target = first && afterById.get(first.id);
  if (!first || !target || !active.some((variant) => afterById.get(variant.id)?.priceCents !== variant.priceCents)) return null;
  const money = (cents: number) => display.money({ amount: cents / 100, currency: before.currency });
  const common = commonPrice(active.map((variant) => variant.priceCents));
  const exceptions = active.filter((variant) => variant.priceCents !== common);
  if (active.length === 1) return `Precio${first.label === noOptionsLabel ? "" : ` de ${first.label}`}: ${money(first.priceCents)} → ${money(target.priceCents)}.`;
  if (exceptions.length === 0) return `Precio de ${active.length} variantes: ${money(common)} → ${money(target.priceCents)}.`;
  return `Precio de ${active.length} variantes → ${money(target.priceCents)}. Antes: ${money(common)}, salvo ${listWithAnd(exceptions.map((variant) => `${variant.label} ${money(variant.priceCents)}`))}. Ya no tienen precios distintos.`;
}

type PhotoAnswer = Readonly<{ lines: readonly string[]; listed: readonly Readonly<{ id: string; lugar: string; direccion: string | null }>[]; notices: readonly string[] }>;

function photoAnswer(source: EditAnswerSource): PhotoAnswer {
  const { photosBefore, photosAfter } = source;
  const beforeIndex = new Map(photosBefore.map((photo, index) => [photo.imageId, index] as const));
  const afterIds = new Set(photosAfter.map((photo) => photo.imageId));
  const lines: string[] = [];
  const listed: { id: string; lugar: string; direccion: string | null }[] = [];
  photosAfter.forEach((photo, index) => {
    const was = beforeIndex.get(photo.imageId);
    if (was === index) return;
    listed.push({ id: photo.imageId, lugar: placeOf(index), direccion: photo.url });
    lines.push(was === undefined ? `Se agregó la ${placeOf(index)} (${addressOf(photo.url)}).` : `La foto ${photo.imageId} pasó de ${placeOf(was)} a ${placeOf(index)}.`);
  });
  photosBefore.forEach((photo: PhotoView, index) => {
    if (!afterIds.has(photo.imageId)) lines.push(`Se quitó la ${placeOf(index)} (${addressOf(photo.url)}).`);
  });
  const notices: string[] = [];
  const principal = photosAfter[0];
  if (principal === undefined) {
    if (photosBefore.length > 0) notices.push(noGeneralPhotosNotice(source.after.name));
  } else if (principal.imageId !== photosBefore[0]?.imageId) {
    const was = beforeIndex.get(principal.imageId);
    notices.push(`La foto principal de ${source.after.name} ahora es ${was === undefined ? "una foto nueva" : `la que era la ${placeOf(was)}`} (${addressOf(principal.url)}).`);
  }
  return { lines, listed, notices };
}

/** The edit answer: each changed field with its before and after, every photo that entered, moved or left with its place and address, and the notices. Long text is cut. */
export function toEditAnswer(source: EditAnswerSource, appLink: (productId: string) => string, display: Display = defaultDisplay): EditProductOutput {
  const { before, after, storefront } = source;
  const offered = !after.hidden && activeOf(after).length > 0;
  const customerLink = storefront?.kind === "published" && offered ? `${storefront.customerBase}${source.productId}` : null;
  const product = { id: source.productId, nombre: after.name, enlace_yoyos: appLink(source.productId), enlace_cliente: customerLink };
  if (!source.changed) return { resumen: [unchangedLine(after.name)], producto: product, avisos: [] };
  const resumen: string[] = [];
  if (before.name !== after.name) resumen.push(`Nombre: ${before.name} → ${after.name}.`);
  if (before.description !== after.description) resumen.push(`Descripción: ${descriptionForAnswer(before.description)} → ${descriptionForAnswer(after.description)}.`);
  const price = priceLine(before, after, display);
  if (price !== null) resumen.push(price);
  if (before.categories.join("\u0000") !== after.categories.join("\u0000")) resumen.push(`Categorías: ${before.categories.join(", ") || "ninguna"} → ${after.categories.join(", ") || "ninguna"}.`);
  if (before.hidden !== after.hidden) resumen.push(`${catalogState(before)} → ${catalogState(after)}.`);
  const photos = photoAnswer(source);
  resumen.push(...photos.lines);
  const avisos = [...photos.notices];
  if (source.hidLastOffered && storefront?.kind === "published") avisos.push(lastVisibleNotice);
  return { resumen, producto: product, ...photos.listed.length > 0 ? { fotos: photos.listed } : {}, avisos };
}

/** Every problem of a refused edit, one line each, then the sentence that says nothing was written. */
function invalidMessage(error: EditInvalidInput): string {
  const photoLines = error.photoProblems.map((problem) => (problem.reason === "repeated" ? repeatedPhotoLinkLine(problem.position, problem.link) : photoRefusalLine(problem.position, problem.link, problem.reason)));
  const closing = error.photoProblems.some((problem) => problem.reason !== "repeated") ? photoRefusalClosing : "No se guardó nada.";
  return [...error.issues.map(writeIssueLine), ...photoLines, closing].join("\n");
}

function refusalOf(error: EditProductError): ToolRunError {
  switch (error.code) {
    case "PRODUCT_NOT_FOUND": return { code: "NOT_FOUND", message: productNotFoundMessage };
    case "INVALID_INPUT": return { code: "INVALID_INPUT", message: invalidMessage(error) };
    case "IMAGE_STORAGE_UNAVAILABLE": return { code: "FAILURE", message: photoStorageFailureMessage };
    case "PERSISTENCE_UNAVAILABLE": return { code: "FAILURE", message: writeFailureMessage };
  }
}

function inputOf(input: Input): EditProductInput {
  const entries = input.fotos ?? input.agregar_fotos;
  return {
    productId: input.producto.toLowerCase(),
    ...input.nombre === undefined ? {} : { name: input.nombre },
    ...input.descripcion === undefined ? {} : { description: input.descripcion },
    ...input.precio === undefined ? {} : { price: input.precio },
    ...input.categorias === undefined ? {} : { categories: input.categorias },
    ...input.en_catalogo === undefined ? {} : { inCatalog: input.en_catalogo !== "no" },
    ...entries === undefined ? {} : { photos: { mode: input.fotos === undefined ? "append" as const : "replace" as const, entries } },
  };
}

export function createEditProductTool(deps: EditProductToolDependencies): RegisteredTool<Input, EditProductOutput> {
  const display = deps.display ?? defaultDisplay;
  return {
    name: editProductToolName, title: "Editar producto", description: editProductDescription, inputSchema: editInput, outputSchema: editOutput,
    sampleOutputs: [sampleEditOutput()],
    async run(input, access): Promise<ToolRun<EditProductOutput>> {
      // A product identifier that is not a UUID cannot exist: it answers like an unknown product, without a read.
      if (!uuid.test(input.producto)) return err({ code: "NOT_FOUND", message: productNotFoundMessage });
      const request = inputOf(input);
      const edited = await deps.edit(request, access);
      if (!edited.success) return err(refusalOf(edited.error));
      // The write is committed: whatever fails from here is an applied write whose answer was lost.
      try {
        return ok({ output: toEditAnswer(edited.data, deps.appLink, display), empty: false });
      } catch (cause) {
        deps.log.error("assistant_product_answer_failed", { companyId: access.companyId, connectionId: access.connectionId, tool: editProductToolName, productId: request.productId, errorCode: cause instanceof Error ? cause.name : "UNKNOWN" });
        return err({ code: "APPLIED_WITHOUT_ANSWER", message: writeAnswerFailureMessage });
      }
    },
  };
}

// The budgeted worst case: a name change and a 5,000-character description (shown cut), `precio` on 100 active variants whose previous prices all differed,
// 12 photos removed and 12 added, and both principal notices.
const long = (length: number, seed = "x") => seed.repeat(Math.ceil(length / seed.length)).slice(0, length);
const sampleId = "0123abcd-0000-4000-8000-000000000000";
const sampleAddress = (index: number) => `https://imagenes.yoyos.lat/${long(150, `fotos%2F${index}`)}`;

function sampleEditOutput(): EditProductOutput {
  const variants = Array.from({ length: 100 }, (_, index) => ({ id: `v${index}`, label: long(maxCombination, `Talla${index} / Azul `), active: true, priceCents: 5000 + index * 10 }));
  const photos = (from: number) => Array.from({ length: 12 }, (_, index) => ({ imageId: `${sampleId.slice(0, -3)}${String(from + index).padStart(3, "0")}`, url: sampleAddress(from + index) }));
  const removed = photos(0);
  const added = photos(100);
  const base: AuditableProduct = { name: long(maxProductName, "Polo "), description: long(5000, "Algodón pima "), hidden: false, currency: "PEN", categories: [], photoIds: removed.map((photo) => photo.imageId), variants };
  const after: AuditableProduct = {
    ...base, name: long(maxProductName, "Camisa "), description: long(5000, "Lino puro "), photoIds: added.map((photo) => photo.imageId),
    variants: variants.map((variant) => ({ ...variant, priceCents: 9_999_999_999 })),
  };
  return toEditAnswer({
    changed: true, productId: sampleId, before: base, after, photosBefore: removed, photosAfter: added, hidLastOffered: true,
    storefront: { kind: "published", customerBase: "https://tienda-con-un-nombre-largo.yoyos.lat/productos/" },
  }, (id) => `https://app.yoyos.lat/products/${id}`);
}
