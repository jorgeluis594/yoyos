import type { LinkRefusal } from "@core/src/features/assistants/application/product-write-ports";

// The texts every write tool shares. Impersonal, factual voice: they state what happened («Se creó…», «No se guardó nada.»), never in
// the first person, because the agent relays them and a first person would read as the agent's. They address the owner as «tu tienda» and
// give remedies as plain instructions; they never name the person's gender («quien administra la tienda»).

/** Told to a read-only connection that calls a write tool by name. */
export const readOnlyWriteMessage =
  "Esta conexión no tiene permiso para cambiar productos. Para darlo, quien administra la tienda debe desconectar este asistente en Yoyos, volver a conectarlo desde los ajustes del asistente y activar «Cambios en tus productos» en la pantalla de Yoyos. No se cambió nada.";

/** Nothing was applied: the transaction was refused, timed out or could not start. */
export const writeFailureMessage = "El cambio no se pudo guardar en este momento. No se aplicó nada; inténtalo de nuevo en unos segundos.";

/** The write was applied but its answer could not be built. */
export const writeAnswerFailureMessage =
  "El cambio se guardó, pero no se pudo preparar la respuesta. No lo repitas todavía: lee el producto con Ver producto para ver cómo quedó.";

export const writeLimitMessage = (limit: number, seconds: number) =>
  `Se alcanzó el límite de ${limit} cambios por minuto de tu tienda. No reintentes antes de ${seconds} segundos.`;

export const productNotFoundMessage = "Ese producto no está en tu tienda. Búscalo con Buscar productos.";
export const variantNotFoundMessage = "Esa variante no está en tu tienda. Búscala con Ver producto.";

/** «1.ª», «2.ª»: the position of a photo in the list the agent sent, as the owner counts it. */
export const photoPosition = (position: number) => `${position}.ª`;

/** One line for a link that could not be imported; `position` counts from 1 in the list the agent sent. */
export function photoRefusalLine(position: number, link: string, reason: LinkRefusal): string {
  const photo = `${photoPosition(position)} foto que enviaste (${link})`;
  switch (reason) {
    case "not_https":
    case "not_public":
    case "unreachable":
    case "http_status": return `No se pudo descargar la ${photo}: el link no responde o no es público.`;
    case "not_image": return `La ${photo} no es una imagen JPEG, PNG o WebP: el link abre una página, no la foto.`;
    case "too_large": return `La ${photo} pesa más de 10 MB.`;
    case "too_many_pixels": return `La ${photo} mide más de 8,000 px por lado o 24 MP.`;
    case "timeout": return `La ${photo} tardó demasiado en descargarse.`;
  }
}

/** Closes the lines of the failed links of one call. */
export const photoRefusalClosing =
  "Las demás fotos estaban bien. No se guardó nada. Se puede repetir sin esas fotos, que se suben desde Yoyos, o con otro link que abra la imagen sin iniciar sesión.";

/** The same repeated link twice in one call. */
export const repeatedPhotoLinkLine = (position: number, link: string) =>
  `La ${photoPosition(position)} foto que enviaste (${link}) repite un link anterior: envía cada foto una sola vez.`;

const firstPersonWords = ["creé", "guardé", "cambié", "quité", "agregué", "apliqué", "pude", "pudimos", "hice", "hicimos", "nuestro", "nuestra", "mi", "mis", "me", "nos"];
const firstPerson = new RegExp(`(?<!\\p{L})(${firstPersonWords.join("|")})(?!\\p{L})`, "iu");

/** The voice rule of the write texts, for tests of every tool: true when the text has no first person. */
export const isImpersonal = (text: string) => !firstPerson.test(text);
