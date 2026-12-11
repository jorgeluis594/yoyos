import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";

const decimalsWord = (count: number) => (count === 2 ? "dos" : String(count));
const ofVariant = (variant: string | null) => (variant === null ? "el producto" : `la variante ${variant}`);
const quoted = (field: string) => `«${field}»`;

/**
 * One Spanish line per problem: what is wrong, where, and the remedy as a plain instruction. Impersonal voice, never first person;
 * the agent relays these lines to the owner.
 */
export function writeIssueLine(issue: WriteIssue): string {
  switch (issue.reason) {
    case "REQUIRED": return `Falta el campo ${quoted(issue.field)}.`;
    case "TOO_LONG": return `El campo ${quoted(issue.field)} admite como máximo ${issue.limit} caracteres.`;
    case "INVALID_PRICE": return `El precio ${issue.amount} de ${ofVariant(issue.variant)} no es válido: debe estar entre ${issue.minimum} y ${issue.maximum}.`;
    case "INVALID_PRECISION": return `${capitalized(ofVariant(issue.variant))} tiene precio ${issue.amount}: usa como máximo ${decimalsWord(issue.maxDecimals)} decimales.`;
    case "INVALID_STOCK": return `El stock de ${ofVariant(issue.variant)} debe ser un número entero de 0 o más.`;
    case "DUPLICATE_SKU": return `El SKU ${issue.sku} ya lo usa otra variante de tu tienda.`;
    case "DUPLICATE_COMBINATION": return `La combinación ${issue.variant} está repetida.`;
    case "INVALID_COMBINATION": return `${capitalized(ofVariant(issue.variant))} no tiene un valor de cada opción: indica un valor por opción.`;
    case "TOO_MANY_VARIANTS": return `Serían ${issue.count} variantes: el máximo es ${issue.limit}.`;
    case "TOO_MANY_OPTIONS": return `Un producto puede tener hasta ${issue.limit} opciones.`;
    case "TOO_MANY_VALUES": return `La opción ${issue.option} puede tener hasta ${issue.limit} valores.`;
    case "DUPLICATE_OPTION": return `La opción ${issue.option} está repetida.`;
    case "DUPLICATE_VALUE": return `El valor ${issue.value} está repetido en la opción ${issue.option}.`;
    case "OPTION_WITHOUT_VALUES": return `La opción ${issue.option} no tiene valores: agrega al menos uno o quítala.`;
    case "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE":
      return `El precio de ${issue.variant ?? "el producto"} (${issue.salePrice}) debe ser mayor que su primer precio por volumen (${issue.volumePrice}).`;
    case "TOO_MANY_PHOTOS": return `${issue.value === null ? "El producto" : issue.value} puede tener hasta ${issue.limit} fotos.`;
    case "DUPLICATE_PHOTO": return "Una foto está repetida en la lista: envía cada foto una sola vez.";
    case "PHOTO_NOT_FOUND": return "Esa foto no es de este producto. Lee el producto con Ver producto y usa los identificadores que devuelve.";
    case "TOO_MANY_CATEGORIES": return `Un producto puede tener hasta ${issue.limit} categorías.`;
    case "UNKNOWN_CATEGORY":
      return issue.storeCategories.length === 0
        ? `Tu tienda no tiene la categoría "${issue.category}" y todavía no tiene ninguna. Créala en Yoyos.`
        : `Tu tienda no tiene la categoría "${issue.category}". Categorías de tu tienda: ${issue.storeCategories.join(", ")}. Créala en Yoyos o usa una de estas.`;
    case "UNUSED_OPTION_VALUE": return `El valor ${issue.value} de ${issue.option} no está en ninguna variante. Agrega sus variantes o quítalo de las opciones.`;
    case "OTHER": return `${issue.variant === null ? "El" : `Para ${ofVariant(issue.variant)}, el`} campo ${quoted(issue.field)} no cumple las reglas de productos de Yoyos: revísalo.`;
  }
}

function capitalized(text: string): string {
  return text === "" ? text : text[0]!.toUpperCase() + text.slice(1);
}

/** Every problem of a refused call, one line each, followed by the sentence that says nothing was written. */
export function writeIssueLines(issues: readonly WriteIssue[]): string[] {
  return [...issues.map(writeIssueLine), "No se guardó nada."];
}
