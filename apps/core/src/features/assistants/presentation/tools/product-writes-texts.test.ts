import { describe, expect, test } from "vitest";
import type { WriteIssue } from "@core/src/features/assistants/domain/write-issues";
import type { LinkRefusal } from "@core/src/features/assistants/application/product-write-ports";
import {
  isImpersonal, photoRefusalClosing, photoRefusalLine, productNotFoundMessage, readOnlyWriteMessage, variantNotFoundMessage,
  writeAnswerFailureMessage, writeFailureMessage, writeLimitMessage,
} from "@core/src/features/assistants/presentation/tools/product-writes-texts";
import { writeIssueLine, writeIssueLines } from "@core/src/features/assistants/presentation/tools/write-issue-texts";

describe("shared write texts", () => {
  test("states the write limit with its number and the seconds to wait", () => {
    expect(writeLimitMessage(20, 23)).toBe("Se alcanzó el límite de 20 cambios por minuto de tu tienda. No reintentes antes de 23 segundos.");
  });

  test("tells apart the nothing-applied and the applied-without-answer failures", () => {
    expect(writeFailureMessage).toContain("No se aplicó nada");
    expect(writeAnswerFailureMessage).toContain("se guardó");
    expect(writeAnswerFailureMessage).not.toContain("No se aplicó nada");
  });

  test("names each failed link by its position, then the link, then the reason", () => {
    expect(photoRefusalLine(2, "https://x.test/a.jpg", "unreachable")).toBe("No se pudo descargar la 2.ª foto que enviaste (https://x.test/a.jpg): el link no responde o no es público.");
    expect(photoRefusalLine(3, "https://x.test/p", "not_image")).toBe("La 3.ª foto que enviaste (https://x.test/p) no es una imagen JPEG, PNG o WebP: el link abre una página, no la foto.");
    expect(photoRefusalLine(1, "https://x.test/b", "too_large")).toBe("La 1.ª foto que enviaste (https://x.test/b) pesa más de 10 MB.");
    expect(photoRefusalLine(1, "https://x.test/b", "too_many_pixels")).toBe("La 1.ª foto que enviaste (https://x.test/b) mide más de 8,000 px por lado o 24 MP.");
    expect(photoRefusalLine(4, "https://x.test/c", "timeout")).toBe("La 4.ª foto que enviaste (https://x.test/c) tardó demasiado en descargarse.");
    expect(photoRefusalClosing).toContain("Las demás fotos estaban bien. No se guardó nada.");
  });

  test("answers every link refusal with a line of its own voice", () => {
    const reasons: LinkRefusal[] = ["not_https", "not_public", "unreachable", "http_status", "too_large", "too_many_pixels", "not_image", "timeout"];
    for (const reason of reasons) expect(photoRefusalLine(1, "https://x.test/a", reason)).toContain("1.ª foto");
  });

  test("keeps every shared text in an impersonal voice", () => {
    const texts = [readOnlyWriteMessage, writeFailureMessage, writeAnswerFailureMessage, writeLimitMessage(20, 5), productNotFoundMessage, variantNotFoundMessage, photoRefusalClosing];
    for (const text of texts) expect(isImpersonal(text), text).toBe(true);
    expect(isImpersonal("Creé el producto.")).toBe(false);
    expect(isImpersonal("No pudimos guardarlo.")).toBe(false);
  });

  test("words the permission text as the product draft does, without the gender of the owner", () => {
    expect(readOnlyWriteMessage).toBe("Este asistente solo puede ver tus productos. Para que pueda cambiarlos, desconéctalo en Yoyos → Ajustes → Asistentes de IA y conéctalo de nuevo activando el permiso.");
    expect(readOnlyWriteMessage).not.toMatch(/dueñ[oa]/i);
  });
});

describe("write issue lines", () => {
  const issues: readonly [WriteIssue, string][] = [
    [{ reason: "INVALID_PRECISION", variant: "M / Azul", amount: "S/ 39.999", maxDecimals: 2 }, "La variante M / Azul tiene precio S/ 39.999: usa como máximo dos decimales."],
    [{ reason: "DUPLICATE_SKU", sku: "POL-M-AZ" }, "El SKU POL-M-AZ ya lo usa otra variante de tu tienda."],
    [{ reason: "DUPLICATE_COMBINATION", variant: "M / Azul" }, "La combinación M / Azul está repetida."],
    [{ reason: "TOO_MANY_VARIANTS", count: 120, limit: 100 }, "Serían 120 variantes: el máximo es 100."],
    [{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", variant: "XL", salePrice: "S/ 20.00", volumePrice: "S/ 25.00" }, "El precio de XL (S/ 20.00) debe ser mayor que su primer precio por volumen (S/ 25.00)."],
    [{ reason: "TOO_MANY_PHOTOS", limit: 8, value: "Rojo" }, "Rojo puede tener hasta 8 fotos."],
    [{ reason: "PHOTO_NOT_FOUND", product: "Blusa lino" }, "Esa foto no es de Blusa lino. Usa los identificadores de Ver producto."],
    [{ reason: "UNKNOWN_CATEGORY", category: "Blusas", storeCategories: ["Casacas", "Polos"] }, "Tu tienda no tiene la categoría \"Blusas\". Categorías de tu tienda: Casacas, Polos. Créala en Yoyos o usa una de estas."],
    [{ reason: "UNUSED_OPTION_VALUE", option: "Talla", value: "XL" }, "El valor XL de Talla no está en ninguna variante. Agrega sus variantes o quítalo de las opciones."],
  ];

  test.each(issues)("words %j as the product draft does", (issue, line) => {
    expect(writeIssueLine(issue)).toBe(line);
  });

  test("answers a store without categories without listing any", () => {
    expect(writeIssueLine({ reason: "UNKNOWN_CATEGORY", category: "Blusas", storeCategories: [] })).toContain("todavía no tiene ninguna");
  });

  test("ends the list of problems saying nothing was written, in an impersonal voice", () => {
    const lines = writeIssueLines(issues.map(([issue]) => issue));
    expect(lines.at(-1)).toBe("No se guardó nada.");
    for (const line of lines) expect(isImpersonal(line), line).toBe(true);
  });

  test("words every reason with a non-empty line", () => {
    const others: WriteIssue[] = [
      { reason: "REQUIRED", field: "nombre" }, { reason: "TOO_LONG", field: "nombre", limit: 200 }, { reason: "INVALID_PRICE", variant: null, amount: "S/ 0.00", minimum: "S/ 0.01", maximum: "S/ 999,999.99" },
      { reason: "INVALID_STOCK", variant: "M" }, { reason: "INVALID_COMBINATION", variant: "M" }, { reason: "TOO_MANY_OPTIONS", limit: 3 }, { reason: "TOO_MANY_VALUES", option: "Talla", limit: 30 },
      { reason: "DUPLICATE_OPTION", option: "Talla" }, { reason: "DUPLICATE_VALUE", option: "Talla", value: "M" }, { reason: "OPTION_WITHOUT_VALUES", option: "Talla" },
      { reason: "DUPLICATE_PHOTO" }, { reason: "TOO_MANY_CATEGORIES", limit: 10 }, { reason: "OTHER", field: "precio", variant: "M" },
    ];
    for (const issue of others) { const line = writeIssueLine(issue); expect(line.length, issue.reason).toBeGreaterThan(10); expect(isImpersonal(line), line).toBe(true); }
  });
});
