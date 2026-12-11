import { descriptionContinues, maxDescription } from "@core/src/features/assistants/domain/product-projection";

// The texts of editar_producto. Impersonal, factual voice like every write text; they never name the owner's gender.

export const editProductDescription = [
  "Cambia un producto de la tienda: su nombre, descripción, precio, categorías, si está en el catálogo y sus fotos generales. Úsala solo cuando quien administra la tienda lo pidió y confirmó el cambio. Solo cambia lo que envías; lo demás queda igual.",
  "producto: el id que devuelve buscar_productos o ver_producto. Envía al menos un cambio.",
  "nombre: hasta 200 caracteres. descripcion: hasta 5,000 caracteres; null la borra. precio: el nuevo precio de venta de todas las variantes activas (una sola cifra, hasta dos decimales, en la moneda del producto); las variantes desactivadas conservan el suyo, y un producto sin opciones cambia el de su única variante. Para el precio de una sola variante usa editar_variante.",
  "categorias: la lista completa y ordenada de categorías de la tienda que ya existen (de 0 a 10 nombres); reemplaza las que tenía y [] las quita todas. Esta herramienta no crea categorías: usa ver_categorias para conocer los nombres. en_catalogo: «sí» o «no»; «no» oculta el producto.",
  "Fotos, una de dos opciones, nunca ambas: agregar_fotos (de 1 a 12 links que empiezan con https:// y abren la imagen) las agrega al final de las fotos generales; fotos es la lista completa y ordenada de fotos generales (de 0 a 12), cada entrada el id de una foto de este producto, tal como lo muestra ver_producto, o el link de una imagen nueva; la primera es la principal y una foto que no aparece en la lista se quita del producto. Un link que ya es el de una foto del producto no la duplica. Deja al menos una foto general, salvo que el dueño pida lo contrario.",
  "Para que un campo quede vacío envía null cuando la herramienta lo admite (descripcion); ninguna palabra o frase vacía un campo. Repetir la misma llamada deja el mismo estado y responde que no había nada que cambiar.",
  "Los cambios se aplican apenas se envían o no se aplica nada: si un dato o una foto falla, la respuesta lista todos los problemas y no se guarda nada. La respuesta dice cómo quedó cada cosa; muéstrasela al dueño sin cambiar su sentido. Si una foto trae direccion en null, dile «Esta foto no se pudo obtener».",
].join(" ");

export const photoStorageFailureMessage = "Las fotos no se pudieron guardar en este momento. No se aplicó nada; inténtalo de nuevo en unos segundos.";
export const unreadableAddress = "Esta foto no se pudo obtener";
export const lastVisibleNotice = "Tu catálogo publicado se quedó sin productos visibles. Tus clientes verán la tienda vacía.";
export const noGeneralPhotosNotice = (name: string) =>
  `${name} se quedó sin fotos generales: su tarjeta del catálogo, el carrito y el checkout mostrarán la inicial. Deja al menos una foto general.`;
export const unchangedLine = (name: string) => `No había nada que cambiar: ${name} ya tenía esos datos.`;

/** A description as the edit answer shows it: cut to 1,000 characters plus the continuation text, «(sin descripción)» when empty. */
export function descriptionForAnswer(text: string | null): string {
  const trimmed = text === null ? "" : text.trim();
  if (trimmed === "") return "(sin descripción)";
  const characters = [...trimmed];
  return characters.length > maxDescription ? `${characters.slice(0, maxDescription).join("")}${descriptionContinues}` : trimmed;
}

/** «a, b y c». */
export function listWithAnd(items: readonly string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`;
}
