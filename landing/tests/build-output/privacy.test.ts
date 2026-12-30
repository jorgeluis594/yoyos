import { describe, expect, test } from "vitest";
import { legalOwner } from "../../src/content/legal-owner";
import { readPage } from "./html";
import { phoneDisplay, whatsappNumber, type VariantName } from "./variants";

const sectionTitles = [
  "1. ¿Quién es responsable de tus datos?",
  "2. ¿Qué datos recogemos?",
  "3. ¿Para qué usamos tus datos?",
  "4. ¿Con qué base usamos tus datos?",
  "5. ¿Cuánto tiempo guardamos tus datos?",
  "6. ¿Quién más trata tus datos? (encargados y transferencias)",
  "7. Tus derechos (ARCO y otros)",
  "8. Banco de datos",
  "9. Seguridad",
  "10. Cookies y analítica",
  "11. La app de Yoyos: qué datos trata",
  "12. Con quién comparte datos la app",
  "13. Cómo eliminar tu cuenta y tu negocio",
  "14. Cambios a esta política",
  "15. Contacto",
];

const email = legalOwner.privacyEmail;
const minimalPhone = `+${whatsappNumber}`;
const normalize = (text: string) => text.replace(/\s+/g, " ").trim();

function readPolicy(variant: VariantName) {
  const page = readPage(variant, "privacidad.html");
  const article = page.querySelector("article");
  const sections = (article?.innerHTML ?? "")
    .split("<h2")
    .slice(1)
    .map((html) => normalize(html.replace(/<[^>]+>/g, " ")));
  return { page, article, text: normalize(article?.text ?? ""), sections };
}

const minimal = readPolicy("minimal");
const full = readPolicy("full");

describe("privacy policy", () => {
  test("/privacidad renders the policy with the configured phone display and the privacy email", () => {
    expect(full.page.querySelectorAll("h1").map((h1) => normalize(h1.text))).toEqual(["Política de privacidad"]);
    expect(full.page.querySelectorAll("article h2").map((h2) => normalize(h2.text))).toEqual(sectionTitles);
    const tables = full.page.querySelectorAll("article table");
    expect(tables.map((table) => table.querySelectorAll("thead th").map((th) => normalize(th.text)))).toEqual([
      ["Proveedor", "Para qué", "Dónde"],
      ["Derecho", "Plazo"],
      ["Dato", "Para qué", "Cuánto tiempo"],
      ["Quién", "Qué recibe", "Para qué"],
    ]);
    expect(tables.map((table) => table.querySelectorAll("tbody tr").length)).toEqual([4, 3, 11, 10]);

    for (const number of [1, 4, 7, 15]) {
      expect(full.sections[number - 1]).toContain(email);
      expect(minimal.sections[number - 1]).toContain(email);
    }
    for (const number of [1, 7, 15]) {
      expect(full.sections[number - 1]).toContain(phoneDisplay);
      expect(minimal.sections[number - 1]).toContain(minimalPhone);
    }
    expect(full.page.querySelector(`article a[href="mailto:${email}"]`)).not.toBeNull();
    expect(minimal.page.querySelector(`article a[href="mailto:${email}"]`)).not.toBeNull();
  });

  test("/privacidad keeps the spaces around inline elements of the approved text", () => {
    for (const { text } of [minimal, full]) {
      expect(text).toContain("presentar un reclamo ante la Autoridad Nacional de Protección de Datos Personales (ANPD)");
      expect(text).toContain("Correo para temas de privacidad: ");
    }
  });

  test("the policy declares each data row and recipient and links the deletion page", () => {
    for (const { page, text, sections } of [minimal, full]) {
      const [data, recipients] = page.querySelectorAll("article table").slice(2).map((table) => table.querySelectorAll("tbody tr").map((row) => normalize(row.text)));
      for (const [index, shown] of [
        ["Cuenta:", "30 días sin uso"], ["Conversaciones con tus compradores", "No se leen grupos, audios, documentos ni estados"],
        ["inteligencia artificial", "90 días"], ["Compradores:", "7 días"], ["Yape", "el pedido guarda el monto, la billetera, el código si lo hay y la hora"], ["Comprobantes de pago", "Mientras exista el negocio"],
        ["Fotos", "productos y logo"], ["Cámara para leer códigos", "La imagen se procesa en el teléfono y no se envía"],
        ["Identificador de avisos", "Hasta que cierras sesión"], ["Cuenta de TikTok", "hasta que la desconectas"], ["Bluetooth", "La búsqueda no se guarda"],
      ].entries()) for (const part of shown) expect(data![index]).toContain(part);
      for (const [index, name] of ["OpenAI", "Cloudflare", "Expo y Google", "Google (ML Kit)", "Resend", "New Relic", "Factpro y SUNAT", "TikTok", "El asistente de IA", "Contabo"].entries()) {
        expect(recipients![index]).toContain(name);
      }
      expect(recipients![0]).toContain("de los productos, el nombre, las fotos, la categoría y las características, las opciones y variantes, los precios y si están a la venta");
      expect(recipients![0]).toContain("y del pedido abierto del chat, sus productos, variantes, cantidades y precios, y lo que falta definir");
      expect(recipients![3]).toContain("No recibe las imágenes");
      expect(page.querySelector('article a[href="https://developers.google.com/ml-kit/android-data-disclosure"]')).not.toBeNull();
      expect(page.querySelector('article a[href="/eliminar-cuenta"]')).not.toBeNull();
      expect(sections[12]).toContain("La eliminación es a pedido");
      expect(text).not.toContain("un máximo de 30 días");
      expect(text).not.toContain("almacenamiento desactivado");
      expect(text).not.toContain("plazo de la sección 5");
      expect(text).not.toContain("tiene sus propias condiciones");
    }
  });

  test("/privacidad names the natural person responsible and leaves no placeholder or RUC", () => {
    for (const { text, sections } of [minimal, full]) {
      expect(sections[0]).toContain(legalOwner.name);
      expect(sections[0]).toContain(legalOwner.address);
      expect(text).not.toMatch(/\[|\]|RUC|Razón social/);
    }
  });
});
