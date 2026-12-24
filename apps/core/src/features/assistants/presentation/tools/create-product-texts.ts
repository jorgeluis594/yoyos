import type { Display } from "@core/src/features/assistants/domain/order-projection";
import { orderPhotos, placeLabel } from "@core/src/features/assistants/domain/photo-places";
import { combinationOf, inCatalogLine, stockLine, type ProjectableProduct } from "@core/src/features/assistants/domain/product-projection";
import type { PhotoProblem } from "@core/src/features/assistants/application/create-product-by-assistant";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import { photoRefusalClosing, photoRefusalLine, repeatedPhotoLinkLine } from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { writeIssueLine } from "@core/src/features/assistants/presentation/tools/write-issue-texts";

// Impersonal, factual voice like every write text: «Se creó…», «No se creó nada.», never a first person.

export const createProductDescription = [
  "Crea un producto nuevo en la tienda: nombre, descripción, categorías que la tienda ya tiene, si está en el catálogo, opciones, variantes con precio y stock, y fotos por link. Úsala solo cuando el dueño pidió crear un producto y aprobó lo que se creará: Yoyos lo aplica en cuanto recibe la llamada.",
  "clave: envía siempre una clave nueva, distinta para cada creación que el dueño aprobó (por ejemplo un texto único de hasta 100 caracteres). Si la respuesta se pierde, repite la llamada con la misma clave y los mismos datos: no se crea otro producto y se devuelve el creado. Con otros datos, la misma clave se rechaza.",
  "en_catalogo es obligatorio: «sí» o «no». «no» crea el producto oculto. Si el dueño no lo dijo, pregúntaselo antes de llamar; nunca pongas un producto frente a los clientes por defecto.",
  "categorias: hasta 10 nombres de categorías que la tienda ya tiene (sin distinguir mayúsculas ni tildes). Esta herramienta no crea categorías: si falta una, la respuesta lista las de la tienda.",
  "opciones: hasta 3, cada una con su nombre y sus valores en orden (por ejemplo Talla con sus tamaños, en el orden que dijo el dueño). variantes: de 1 a 100, cada una con sus valores en el orden de las opciones, precio, stock entero de 0 o más y, si el dueño lo dio, sku y precio_compra. Solo se crean las combinaciones que listes en variantes: la herramienta no genera las que falten, y cada valor de opciones debe estar en alguna variante. Un producto sin opciones no envía opciones y lleva exactamente una variante con valores [].",
  "precio y precio_compra: el monto exacto que dijo el dueño, con hasta dos decimales («59.90»); un monto con más decimales se rechaza, no se redondea.",
  "fotos: hasta 12 links que empiecen con https:// y abran la imagen misma (JPEG, PNG o WebP de hasta 10 MB), en orden; la primera es la principal y todas quedan como fotos generales. Un link a una página o que pide iniciar sesión se rechaza. Si algún dato o link falla, no se crea nada y la respuesta lista todos los problemas.",
  "almacen: solo si la tienda usa almacenes. El nombre del almacén donde está el stock inicial; sin él queda en el de la sucursal principal y la respuesta lo dice.",
  "La respuesta confirma lo creado y da cada foto con su lugar, su identificador y su dirección, y los enlaces del producto. Un producto creado hace menos de un minuto con el mismo nombre y las mismas opciones, sin clave, se rechaza apuntando al existente.",
].join(" ");

export const keyReusedMessage = (name: string | null, link: string) =>
  `Esta clave ya se usó para crear ${name ?? "otro producto"} con otros datos: ${link}. No se creó nada. Para crear otro producto, usa una clave nueva.`;

export const twinCreatedMessage = (name: string, link: string) =>
  `Hace menos de un minuto se creó ${name} con las mismas opciones: ${link}. No se creó otro. Si era un reintento, ya está creado. Para crear otro igual a propósito, pídelo de nuevo con una clave nueva o cambia el nombre.`;

const mixedClosing = "No se creó nada. Corrige lo anterior y vuelve a llamar; las fotos que fallan se pueden subir desde Yoyos o enviar con otro link que abra la imagen sin iniciar sesión.";

const photoLine = (problem: PhotoProblem) => problem.reason === "repeated"
  ? repeatedPhotoLinkLine(problem.position, problem.link)
  : photoRefusalLine(problem.position, problem.link, problem.reason);

/** Every problem of a refused create, one line each, then what to do: nothing was created. */
export function createRefusalMessage(issues: readonly WriteIssue[], photos: readonly PhotoProblem[]): string {
  const closing = photos.length === 0 ? "No se creó nada." : issues.length === 0 ? photoRefusalClosing.replace("No se guardó nada.", "No se creó nada.") : mixedClosing;
  return [...issues.map(writeIssueLine), ...photos.map(photoLine), closing].join("\n");
}

export const replayNotice = "Esta clave ya se había usado con los mismos datos: no se creó otro producto. Esta es la respuesta con el producto como está ahora.";
export const stockPlaceNotice = (place: Readonly<{ name: string; mainBranch: boolean }>) =>
  `El stock inicial quedó en el almacén ${place.name}${place.mainBranch ? ", el de la sucursal principal" : ""}.`;
export const notCreated = "No se creó nada.";
export const noPhotosNotice = "Sin fotos: agrégalas con un link o desde Yoyos.";

export type CreateAnswer = Readonly<{
  resumen: readonly string[];
  producto: Readonly<{ id: string; nombre: string; enlace_yoyos: string; enlace_cliente: string | null }>;
  fotos?: readonly Readonly<{ id: string; lugar: string; direccion: string | null }>[];
  avisos: readonly string[];
}>;

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** «Se creó Blusa lino con 6 variantes (Rojo / S … Azul / L) a S/ 59.90.» or «… de S/ 59.90 a S/ 65.00.» */
function createdLine(product: ProjectableProduct, display: Display): string {
  const { variants } = product;
  const count = variants.length;
  const combos = variants.map((variant) => combinationOf(variant.values));
  const shown = count <= 1 || product.options.length === 0 ? "" : count === 2 ? ` (${combos[0]} y ${combos[1]})` : ` (${combos[0]} … ${combos[count - 1]})`;
  const prices = variants.map((variant) => variant.salePrice);
  const lowest = prices.reduce((min, price) => (price.amount < min.amount ? price : min), prices[0]!);
  const highest = prices.reduce((max, price) => (price.amount > max.amount ? price : max), prices[0]!);
  const price = lowest.amount === highest.amount ? `a ${display.money(lowest)}` : `de ${display.money(lowest)} a ${display.money(highest)}`;
  return `Se creó ${product.name} con ${count} ${plural(count, "variante", "variantes")}${shown} ${price}.`;
}

/** The create answer: what was created, its stock, catalog presence, categories, each photo by place, identifier and address, and the links. Never a customer field. */
export function toCreateAnswer(product: ProjectableProduct, replayed: boolean, context: Readonly<{ display: Display; appLink: (productId: string) => string }>): CreateAnswer {
  const stock = stockLine(product.active);
  const resumen = [
    createdLine(product, context.display),
    ...stock === undefined ? [] : [stock],
    `${inCatalogLine(product)}.`,
    ...product.categories.length === 0 ? [] : [`Categorías: ${product.categories.join(", ")}`],
    ...product.photos.length === 0 ? [noPhotosNotice] : [],
  ];
  return {
    resumen,
    producto: { id: product.id, nombre: product.name, enlace_yoyos: context.appLink(product.id), enlace_cliente: product.customerLink },
    ...product.photos.length === 0 ? {} : { fotos: orderPhotos(product.photos).map((photo) => ({ id: photo.id, lugar: placeLabel(photo.placement), direccion: photo.url })) },
    avisos: replayed ? [replayNotice] : [],
  };
}
